import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate as settle } from 'node:timers/promises';
import test from 'node:test';
import { transformWithOxc } from 'vite';
import { locateDevice, savedServicePoint, serviceLocationPayload } from '../src/utils/serviceLocation.js';

const url = code => `data:text/javascript,${encodeURIComponent(code)}`;
const hooks = url(`export const useState = v => globalThis.locationUI.state(v);
  export const useEffectEvent = fn => fn;
  export const useEffect = (fn, deps) => globalThis.locationUI.effect(fn, deps);
  export const useRef = v => globalThis.locationUI.ref(v);
  export const useCallback = fn => fn;
  export const useMemo = fn => fn();`);

async function compile(name, transform) {
  const source = await readFile(new URL(`../src/components/location/${name}.jsx`, import.meta.url), 'utf8');
  const { code } = await transformWithOxc(transform(source.replace("'react'", JSON.stringify(hooks))), name + '.jsx', { jsx: { runtime: 'automatic' } });
  return (await import(url(code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)))).default;
}
const Fields = await compile('ServiceLocationFields', source => source
  .replace("'../../utils/serviceLocation.js'", JSON.stringify(import.meta.resolve('../src/utils/serviceLocation.js')))
  .replace("'./ServiceMap.jsx'", JSON.stringify(url('export default function MockMap() {}'))));
const maplibre = url(`export const setWorkerUrl = () => {};
  export const Map = globalThis.stubMap; export const Marker = globalThis.stubMarker;
  export class NavigationControl {}`);
const liveMap = url((await readFile(new URL('../src/components/location/useLiveMap.js', import.meta.url), 'utf8'))
  .replace("'react'", JSON.stringify(hooks)));
const MapComponent = await compile('ServiceMap', source => source
  .replace("import 'maplibre-gl/dist/maplibre-gl.css';", '')
  .replace("'./useLiveMap.js'", JSON.stringify(liveMap))
  .replace(/import workerUrl[^;]+;/, "const workerUrl = 'worker';")
  .replace('import.meta.env.VITE_SERVICE_MAP_STYLE_URL', 'undefined')
  .replace("import('maplibre-gl')", `import(${JSON.stringify(maplibre)})`));

function text(node) {
  if (Array.isArray(node)) return node.map(text).join('');
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return node?.props ? text(node.props.children) : '';
}
function find(node, predicate) {
  if (Array.isArray(node)) return node.map(item => find(item, predicate)).find(Boolean);
  return node?.props ? predicate(node) ? node : find(node.props.children, predicate) : undefined;
}
function harness(Component, props) {
  let cursor, effects, tree;
  const slots = [];
  const state = {
    state(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
    },
    ref(initial) { return slots[cursor++] ||= { current: initial }; },
    effect(fn, deps) {
      const index = cursor++, previous = slots[index];
      if (!previous || deps.some((value, i) => previous.deps[i] !== value)) {
        previous?.cleanup?.();
        const entry = { deps };
        slots[index] = entry;
        effects.push(() => { entry.cleanup = fn(); });
      }
    },
  };
  function render() {
    globalThis.locationUI = state;
    cursor = 0;
    effects = [];
    tree = Component(props);
    effects.forEach(effect => effect());
  }
  render();
  return {
    render, unmount() { slots.forEach(slot => slot?.cleanup?.()); },
    get tree() { return tree; },
    button(label) { return find(tree, node => node.type === 'button' && text(node) === label); },
  };
}

test('selecting a pin requires confirmation and GPS device location is separate', t => {
  let resolve, reject;
  const original = Object.getOwnPropertyDescriptor(navigator.__proto__, 'geolocation');
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
    getCurrentPosition(onPosition, onFailure) { resolve = onPosition; reject = onFailure; },
  } });
  t.after(() => {
    if (original) Object.defineProperty(navigator.__proto__, 'geolocation', original);
    delete navigator.geolocation;
  });
  const props = { serviceArea: 'Islamabad', address: 'Fixture Street', landmark: '', point: null, setPoint: value => { props.point = value; } };
  const h = harness(Fields, props);
  t.after(h.unmount);
  assert.equal(resolve, undefined);
  h.button('Use my location').props.onClick();
  h.render();
  assert.match(text(h.tree), /Finding your location/);
  reject({ code: 1 });
  h.render();
  assert.match(text(h.tree), /permission was denied/);
  h.button('Use my location').props.onClick();
  resolve({ coords: { latitude: 33.7, longitude: 73.1, accuracy: 140 } });
  h.render();
  assert.equal(props.point, null);
  assert.match(text(h.tree), /accuracy ±140 m.*GPS accuracy is low/);
  h.button('Place service pin at device location').props.onClick();
  h.render();
  assert.equal(props.point.confirmed, false);
  assert.equal(props.point.source, 'GPS');
  h.button('Confirm service pin').props.onClick();
  h.render();
  assert.equal(props.point.confirmed, true);
  const preview = find(h.tree, node => node.type?.name === 'MockMap');
  preview.props.onPick({ latitude: 33.6, longitude: 73.2 });
  h.render();
  assert.deepEqual(props.point, { latitude: 33.6, longitude: 73.2, source: 'MAP_PIN', confirmed: false });
  h.button('Use address only').props.onClick();
  assert.equal(props.point, null);
});

test('late GPS callbacks are ignored and manual location never derives a pin from the map center', () => {
  let success, error;
  const stop = locateDevice({ getCurrentPosition(a, b) { success = a; error = b; } },
    () => assert.fail('Late callback'), () => assert.fail('Late failure'));
  stop();
  success({ coords: { latitude: 33.7, longitude: 73.1 } });
  error({ code: 1 });
  assert.deepEqual(serviceLocationPayload({ serviceArea: 'Islamabad', detailedAddress: ' House 4 ', landmark: '', point: null }),
    { serviceArea: 'Islamabad', detailedAddress: 'House 4', landmark: null, latitude: null, longitude: null, locationSource: 'MANUAL' });
  assert.equal(savedServicePoint({ latitude: 33.7, longitude: 73.1, locationSource: null }), null);
});

test('map uses explicit picks, handles unavailable tiles, and removes map and marker listeners', async t => {
  const instances = [], markers = [], selections = [];
  const center = { wrap: () => ({ lat: 33.66, lng: 73.05 }) };
  globalThis.stubMap = class {
    events = new globalThis.Map();
    constructor(options) { this.options = options; instances.push(this); }
    addControl() {}
    getCanvas() { return { setAttribute() {} }; }
    on(name, callback) { this.events.set(name, callback); }
    off(name) { this.events.delete(name); }
    getBounds() { return { contains: () => false }; }
    easeTo() {}
    jumpTo() {}
    getCenter() { return center; }
    remove() { this.removed = true; this.events.clear(); }
  };
  globalThis.stubMarker = class {
    constructor() { markers.push(this); }
    setLngLat() { return this; }
    addTo() { return this; }
    getElement() { return { setAttribute() {} }; }
    on(name, callback) { this[name] = callback; }
    getLngLat() { return center; }
    remove() { this.removed = true; }
  };
  const props = { serviceArea: 'Rawalpindi', onPick: value => selections.push(value) };
  const h = harness(MapComponent, props);
  t.after(h.unmount);
  assert.match(text(h.tree), /Loading the map/);
  await settle();
  const map = instances[0];
  assert.match(map.options.style, /openfreemap.*liberty/);
  map.events.get('load')();
  h.render();
  assert.deepEqual(selections, []);
  h.button('Place pin at map center').props.onClick();
  map.events.get('click')({ lngLat: center });
  assert.deepEqual(selections, [{ latitude: 33.66, longitude: 73.05 }, { latitude: 33.66, longitude: 73.05 }]);
  props.point = selections[0];
  h.render();
  markers[0].dragend();
  assert.equal(selections.length, 3);
  map.events.get('error')();
  h.render();
  assert.match(text(h.tree), /Map unavailable.*written address/);
  h.unmount();
  assert.equal(map.removed, true);
  assert.equal(markers[0].removed, true);
  assert.equal(map.events.size, 0);
});
