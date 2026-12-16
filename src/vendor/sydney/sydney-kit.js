// Sydney city kit for three.js (r160+). Buildings are stacks of shared parts; a city is a list of short data lines.
//   const kit = await createSydneyKit({ modelUrl })
//   scene.add(kit.build([{ type: 'terrace', at: [0, .42, 0], turn: 0, floors: 2, top: 'parapet', palette: 'lemon' }]))
//   const city = kit.city(layout); city.userData.update(camera)   // each frame, for level of detail
//   const plants = kit.field([['gum', x, y, z, turn, scale, 'gum'], ...]); plants.userData.update(camera)   // each frame
//   kit.setNight(0..1)   // window and lamp level
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

// wall, trim, roof, accent, glass. Plants: leaf tip, leaf base, unused, trunk.
export const PALETTES = {
  terrace: { lemon: ['#f2cf7d', '#fffaf0', '#5f7896', '#23707c'], sky: ['#8fbfdc', '#ffffff', '#66748f', '#d95f43'], coral: ['#ee9c7c', '#fff4e6', '#5b6f8c', '#7a3550'], white: ['#f7f0e2', '#33506b', '#6c7f98', '#24506b'],
    mint: ['#9fd0b4', '#ffffff', '#66788f', '#215a60'], lilac: ['#c3afdf', '#ffffff', '#6a7397', '#54407c'], ochre: ['#dda24e', '#fff3dc', '#55698a', '#2c5f52'], teal: ['#5fa5a4', '#fff8ea', '#58698a', '#e2a53f'] },
  flats: { brick: ['#cc7757', '#fdebd0', '#dd7a4c', '#237a80'], plum: ['#b06a6c', '#f8e4cf', '#c26f55', '#e8b245'], cream: ['#f0d9ad', '#ffffff', '#dc7048', '#2f7d8a'], aqua: ['#86c7c4', '#ffffff', '#e57b50', '#e2604a'] },
  civic: { sandstone: ['#e8bb7a', '#fff0d0', '#5f7a9a', '#62b09a'], honey: ['#dd9f5a', '#fde3b8', '#a05c46', '#74b5a0'], pale: ['#f0dfc0', '#ffffff', '#6d83a3', '#4f9aa6'] },
  tower: { harbour: ['#5f93bd', '#f4f8fb', '#b9c4cc', '#f2a94a', '#6fb2dc'], teal: ['#4f9299', '#f1f7f2', '#b9c4cc', '#f08060', '#63c0bb'], bronze: ['#b27c55', '#ffeeda', '#c5b8ac', '#3b8795', '#dd9d6c'], pearl: ['#d3deea', '#ffffff', '#c3ccd2', '#4a8cb8', '#9cc6e2'] },
  pub: { green: ['#f3dfb6', '#fff8e8', '#5f7896', '#1f6f5c'], ochre: ['#e0a04f', '#fff1d8', '#5f7896', '#1d5f86'], rose: ['#e59a8c', '#fff6ea', '#5f7896', '#7a3048'], blue: ['#6fa3cc', '#ffffff', '#5f7896', '#e0673f'] },
  bungalow: { brick: ['#c46a4a', '#fdeed6', '#dc6f44', '#2a7268'], cream: ['#f1dcb2', '#ffffff', '#cf6543', '#356f92'], sage: ['#a4bd90', '#fffaec', '#c9654a', '#7d3c44'], sky: ['#9cc5de', '#ffffff', '#5f7896', '#e3a241'], plum: ['#a86468', '#fbe9d4', '#5c6a88', '#e0b050'] },
  deco: { aqua: ['#f4ead6', '#ffffff', '#dd7a4c', '#3fa7ab'], cream: ['#f5dca8', '#ffffff', '#dd7a4c', '#e2674b'], coral: ['#f0a588', '#fff8ec', '#dd7a4c', '#2d7f95'], blue: ['#a4cbe6', '#ffffff', '#dd7a4c', '#2f62a6'] },
  warehouse: { sandstone: ['#e0ac68', '#fbe2b6', '#5b7090', '#1f6f66'], brick: ['#b9634a', '#f6d9b2', '#65748f', '#24597c'], pale: ['#eedbb8', '#ffffff', '#b8604a', '#2c6d84'] },
  wharf: { mint: ['#3f8f88', '#f8efdc', '#8fa3b8', '#f0b24a'], blue: ['#3c6fa8', '#ffffff', '#8c9db5', '#f2b04c'], red: ['#b8503e', '#fff2dc', '#7f8fa8', '#2b6d7c'] },
  block: { rose: ['#e2a08c', '#fff4e6', '#5f7896', '#8c3149'], cream: ['#f0dcb4', '#ffffff', '#5f7896', '#1f7a72'], ochre: ['#dc9c4c', '#fff0d4', '#5f7896', '#2a5d8c'], teal: ['#4f9a98', '#fff6e4', '#5f7896', '#e4693f'], coral: ['#fbeedb', '#ffffff', '#5f7896', '#e05a45'] },
  slab: { aqua: ['#e9dcc8', '#fffaf0', '#b9c4cc', '#3fa3a8', '#7fb4d2'], coral: ['#eadbc6', '#fff8ee', '#b9c4cc', '#ee7c5a', '#84b2cf'], pearl: ['#cfdae6', '#ffffff', '#b9c4cc', '#f0b048', '#78aed6'] },
  round: { pearl: ['#dbe3ea', '#ffffff', '#b9c4cc', '#f0a545', '#6fa8cf'], bronze: ['#c79468', '#fff2e0', '#b9c4cc', '#2f7f8e', '#c98f66'], blue: ['#7faad0', '#ffffff', '#b9c4cc', '#ee7a55', '#5c9fd2'] },
  sculpt: { harbour: ['#6ea3cc', '#f2f8fc', '#b9c4cc', '#f0a545', '#62a8da'], teal: ['#5aa3a4', '#f2faf5', '#b9c4cc', '#ee7a55', '#5ac0bb'], rose: ['#e0a08e', '#fff4ea', '#b9c4cc', '#2f7f8e', '#eba58c'] },
  pavilion: { beach: ['#fff3dc', '#ffffff', '#e0744a', '#2b86a8'], peach: ['#f8cfa6', '#ffffff', '#d9633f', '#1f7a80'] },
  bridge: { steel: ['#8093b0', '#e8d3b0', '', '#2f6cc0'] }, skytower: { gold: ['#e9e4da', '#fffaf0', '#e8cfa4', '#e9a93a', '#8fb9d8'] },
  thing: { red: ['#f0c9a0', '#fff4e4', '#2f4f7a', '#e2503c'], cobalt: ['#f0c9a0', '#ffffff', '#e2a53f', '#2f6cc0'], yellow: ['#f0c9a0', '#ffffff', '#e2674b', '#f4b63c'], white: ['#f0c9a0', '#ffffff', '#3f8f88', '#f6f0e6'], teal: ['#f0c9a0', '#fff8e8', '#f2b04c', '#2f9a98'], coral: ['#f0c9a0', '#fff8ec', '#2f6cc0', '#f27a58'], sky: ['#f0c9a0', '#fff6dc', '#f2b04c', '#3f9fd8'],
    a: ['#e8b48c', '#f4d27a', '#39507c', '#e2604a'], b: ['#b97d58', '#4a3429', '#e9dcc4', '#2f8f98'], c: ['#f0c9a0', '#8c5a3a', '#4a5f8c', '#f6f0e4'], d: ['#8a5a3e', '#2e2a30', '#d9a35c', '#f2b23c'], e: ['#eabf98', '#e7e0d0', '#5a4a6c', '#7f68b8'] },
  plant: { fig: ['#6fae4e', '#12544f', '', '#8d7b72'], leaf: ['#93bd4c', '#1f6a55', '', '#7a5d4c'], gold: ['#f9c43e', '#b9662c', '', '#6f5448'], purple: ['#b58be8', '#5a45a8', '', '#75604f'], gum: ['#a3bd74', '#2a6c68', '', '#ead9c8'], goldgum: ['#dcc064', '#4f7f5c', '', '#f0dfce'],
    deep: ['#3f9068', '#0c4350', '', '#6f5548'], palm: ['#8cc258', '#1c6a58', '', '#a58a70'], coast: ['#7fae9a', '#2a6570', '', '#7a5d4c'], straw: ['#f6cf67', '#a97a34', '', ''], olive: ['#d3b850', '#80803a', '', ''], green: ['#a9c056', '#4f7d46', '', ''], lily: ['#7c7cf4', '#4a8a52', '', '#4f8d4e'], stone: ['#f0c48c', '#8f6f78', '', ''] },
}
const THINGS = ['car', 'van', 'bus', 'tram', 'person', 'cafe', 'beachset', 'yacht', 'bridge', 'skytower'], PLANTS = ['fig', 'jacaranda', 'gum', 'norfolk', 'palm', 'shrub', 'grass', 'reed', 'agapanthus', 'rock']
const paletteOf = (type, name) => { const set = PALETTES[type] ?? PALETTES[THINGS.includes(type) ? 'thing' : PLANTS.includes(type) ? 'plant' : type]; return set[name] ?? Object.values(set)[0] }
// How each building stacks. `tops` and `adds` are the swappable pieces; `bays` repeats a building sideways.
const up = (type, plain) => (f, b) => [`${type}_ground`, ...Array(f - 1).fill(b.add?.includes('balcony') ? `${type}_floor_balcony` : plain ?? `${type}_floor`)]
export const RECIPES = {
  terrace: { floors: [2, 3], tops: ['parapet', 'gable'], stack: up('terrace', 'terrace_upper') },
  flats: { floors: [2, 6], tops: ['hip', 'deco'], adds: ['balcony'], stack: up('flats') },
  civic: { floors: [2, 4], top: 'civic_top', adds: ['clock'], stack: up('civic') },
  tower: { floors: [3, 10], tops: ['crown', 'flat'], stack: (f, b) => b.top === 'flat' ? up('tower')(f, {}) : ['tower_ground', ...Array(Math.ceil((f - 1) * .6)).fill('tower_floor'), 'tower_setback', ...Array(f - 1 - Math.ceil((f - 1) * .6)).fill('tower_slim')] },
  pub: { floors: [2, 3], top: 'pub_top_sign', stack: up('pub', 'pub_upper') },
  bungalow: { tops: ['gable', 'hip'], stack: () => ['bungalow_ground'] },
  deco: { floors: [2, 8], tops: ['fin', 'flat'], adds: ['balcony'], stack: up('deco') },
  warehouse: { floors: [1, 4], bays: [1, 8], top: 'warehouse_top', stack: up('warehouse', 'warehouse_upper') },
  wharf: { bays: [1, 8] }, pavilion: { bays: [1, 6] },
  block: { floors: [1, 8], tops: ['cornice', 'flat'], adds: ['sign'], stack: up('block') },
  slab: { floors: [4, 14], top: 'slab_top', stack: up('slab') },
  round: { floors: [3, 11], top: 'round_top', stack: up('round') },
  sculpt: { tops: ['twist', 'taper'], stack: () => ['sculpt_ground'] },
}
// Distant stand-ins: [part, width, depth, sideways offset]. Anything not listed keeps its full model.
const FAR = {
  terrace: () => ['terrace_far', 1, 1], bungalow: () => ['bungalow_far', 1, 1], flats: b => [b.top === 'deco' ? 'box_far' : 'hip_far', 2, 1.5], deco: () => ['box_far', 2.15, 1.65], block: () => ['box_far', 1.9, 1.9], pub: () => ['box_far', 1.5, 1.5],
  tower: b => [b.top === 'flat' ? 'tall_far' : 'setback_far', 2.2, 2.2], slab: () => ['tall_far', 2.6, 1.4], round: () => ['round_far', 2.3, 2.3], sculpt: b => [`sculpt_${b.top ?? 'twist'}_far`, 1, 1],
  warehouse: b => Array.from({ length: b.bays ?? 3 }, (_, i) => ['warehouse_far', 1, 1, i - ((b.bays ?? 3) - 1) / 2]),
}
const REACH = { terrace: 24, bungalow: 20, flats: 25, deco: 30, block: 27, pub: 26, tower: 34, slab: 32, round: 34, sculpt: 34, warehouse: 30, person: 30, car: 44, van: 44, bus: 60, tram: 60, cafe: 36, beachset: 38 }
const GLASS = '#7fa9be', ROLES = ['iWall', 'iTrim', 'iRoof', 'iAccent', 'iGlass']


export async function createSydneyKit({ modelUrl, patch = s => s, time = { value: 0 }, sunDir = { value: new THREE.Vector3(0, 1, 0) }, sunColour = { value: new THREE.Color(1, 1, 1) } }) {
  // modelUrl may be one file or a list, such as [kit, landmarks].
  const files = await Promise.all([modelUrl].flat().map(u => new GLTFLoader().loadAsync(u))), parts = {}
  for (const gltf of files) gltf.scene.traverse(o => { if (o.isMesh) parts[o.name] = { geometry: o.geometry, height: o.userData.height, triangles: o.userData.triangles } })
  const night = { value: 0 }
  // Each vertex knows its role (wall, trim, roof, accent, glass, leaf); each item brings the colours. Two materials cover the whole city.
  const make = plant => {
    const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: plant ? THREE.DoubleSide : THREE.FrontSide })
    const shader = s => {
      patch(s); s.uniforms.uNight = night; s.uniforms.uWind = time; s.uniforms.uKitSun = sunDir; s.uniforms.uKitSunC = sunColour
      s.vertexShader = `attribute vec4 _kit; ${ROLES.map(r => `attribute vec3 ${r};`).join('')} attribute float iSeed; uniform float uWind;
        varying vec3 vTint; varying float vGlass; varying float vPick; varying float vLeaf; varying vec3 vWorld;\n` + s.vertexShader.replace('#include <color_vertex>', `#include <color_vertex>
        vec3 kit = vec3(_kit.x, _kit.x > 6.5 ? _kit.y / 64. : _kit.y / 255., _kit.z / 200.);
        vTint = _kit.x < .5 ? iWall : _kit.x < 1.5 ? iTrim : _kit.x < 2.5 ? iRoof : _kit.x < 3.5 ? iAccent : _kit.x < 4.5 ? iGlass : _kit.x < 6.5 ? vColor.rgb : mix(iTrim, iWall, kit.z) * (.9 + .2 * fract(iSeed * .618));
        if (_kit.x < 4.5) vTint *= kit.z;
        vLeaf = step(6.5, _kit.x);
        vGlass = _kit.x > 5.5 && _kit.x < 6.5 ? 2. : (_kit.x > 3.5 && _kit.x < 4.5 ? 1. : 0.);
        vPick = fract(sin(kit.y * 91.7 + iSeed * 37.3 + instanceMatrix[3].y * 5.1) * 4375.5);`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        if (_kit.x > 6.5) { float sway = _kit.y / 64.; vec2 o = instanceMatrix[3].xz; transformed.x += (sin(uWind * 1.4 + o.x * .55 + o.y * .3) * .07 + sin(uWind * 3.1 + o.x + position.z * 3.) * .022) * sway; transformed.z += sin(uWind * 1.1 + o.y * .6 + position.x * 2.) * .04 * sway; }
        vWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.)).xyz;`)
      s.fragmentShader = 'uniform float uNight; uniform vec3 uKitSun, uKitSunC; varying vec3 vTint; varying float vGlass; varying float vPick; varying float vLeaf; varying vec3 vWorld;\n' + s.fragmentShader
        .replace('#include <normal_fragment_begin>', plant ? THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0') : '#include <normal_fragment_begin>')
        .replace('#include <color_fragment>', `diffuseColor.rgb = vTint * mix(vec3(.9, .9, 1.), vec3(1.03, 1.01, .98), smoothstep(.3, 5., vWorld.y));
          if (vGlass > .5 && vGlass < 1.5) diffuseColor.rgb *= mix(.82 + .3 * vPick, .35, uNight);`)
        .replace('#include <emissivemap_fragment>', `
          float lit = vGlass > 1.5 ? 1. : vGlass > .5 ? step(.52, vPick) * smoothstep(0., .3, uNight - fract(vPick * 5.) * .55) : 0.;
          vec3 lamp = mix(vec3(1., .56, .17), vec3(1., .78, .42), fract(vPick * 13.));
          totalEmissiveRadiance += lamp * lit * (.1 * step(1.5, vGlass) + uNight * (.55 + .3 * fract(vPick * 7.)));
          float back = max(dot(normalize(vWorld - cameraPosition), uKitSun), 0.); // sunlight through leaves
          totalEmissiveRadiance += vTint * uKitSunC * vLeaf * (.05 + .42 * back * back * back);`)
    }
    m.onBeforeCompile = shader; m.customProgramCacheKey = () => 'sydney-kit-' + plant
    return m
  }
  const solid = make(false), leafy = make(true), colour = new THREE.Color(), axis = new THREE.Vector3(0, 1, 0)
  const tints = {}, tint = (type, name) => tints[type + name] ??= (p => ROLES.flatMap((_, r) => colour.set(p[r] || GLASS).toArray()))(paletteOf(type, name))
  // Returns [part, x, y, z, turn] for every piece of one building.
  function plan(b) {
    const r = RECIPES[b.type]
    if (!r) return [[PLANTS.includes(b.type) ? `${b.type}_tree` : `${b.type}_body`, 0, 0, 0, 0]]
    const n = THREE.MathUtils.clamp(b.bays ?? 3, ...(r.bays ?? [1, 1])), out = []
    if (b.type === 'wharf') { out.push(['wharf_front', 0, 0, n * 1.5, 0]); for (let i = 0; i < n; i++) out.push(['wharf_bay', 0, 0, .75 + i * 1.5, 0]); return out }
    if (b.type === 'pavilion') { out.push(['pavilion_centre', 0, 0, 0, 0]); for (const s of [-1, 1]) { for (let i = 0; i < n; i++) out.push(['pavilion_bay', s * (1.16 + i * .62), 0, 0, 0]); out.push(['pavilion_end', s * (.85 + n * .62), 0, 0, s > 0 ? 0 : Math.PI]) } return out }
    const f = r.floors ? THREE.MathUtils.clamp(b.floors ?? r.floors[0], ...r.floors) : 1, top = b.top ?? r.tops?.[0], list = []
    let y = 0
    for (const name of r.stack(f, { ...b, top })) { list.push([name, y]); y += parts[name].height }
    list.push([r.top ?? `${b.type}_top_${top}`, y])
    for (const a of b.add ?? []) if (parts[`${b.type}_add_${a}`]) list.push([`${b.type}_add_${a}`, y])
    const bays = r.bays ? n : 1
    for (let i = 0; i < bays; i++) for (const [name, h] of list) out.push([name, i - (bays - 1) / 2, h, 0, 0])
    return out
  }
  const PER = 16 // five colours and a seed for every copy
  function batch(name, count, cast) {
    const g = new THREE.BufferGeometry(), src = parts[name].geometry, data = new THREE.InstancedInterleavedBuffer(new Float32Array(count * PER), PER)
    g.setIndex(src.index); for (const k in src.attributes) g.setAttribute(k, src.attributes[k])
    ROLES.forEach((role, r) => g.setAttribute(role, new THREE.InterleavedBufferAttribute(data, 3, r * 3))); g.setAttribute('iSeed', new THREE.InterleavedBufferAttribute(data, 1, 15))
    const mesh = new THREE.InstancedMesh(g, /_(tree|far)$/.test(name) ? leafy : solid, count); mesh.name = name; mesh.castShadow = cast; mesh.receiveShadow = true; mesh.userData.data = data
    return mesh
  }
  const put = (mesh, i, m, colours, seed) => { mesh.setMatrixAt(i, m); mesh.userData.data.array.set(colours, i * PER); mesh.userData.data.array[i * PER + 15] = seed }
  return {
    parts, night, solid, leafy,
    setNight(v) { night.value = v },
    stats: b => { const p = plan(b); return { pieces: p.length, triangles: p.reduce((n, [k]) => n + parts[k].triangles, 0) } },
    // Every part used anywhere in the layout becomes one InstancedMesh, so cost follows the number of part types, not buildings.
    build(layout) {
      const bins = {}, group = new THREE.Group(), q = new THREE.Quaternion(), base = new THREE.Matrix4(), local = new THREE.Matrix4()
      layout.forEach((b, i) => {
        const s = b.scale ?? 1; base.compose(new THREE.Vector3(...b.at), q.setFromAxisAngle(axis, (b.turn ?? 0) * Math.PI / 180), new THREE.Vector3(s, s * (b.stretch ?? 1), s))
        for (const [name, x, y, z, turn] of plan(b)) (bins[name] ??= []).push({ c: tint(b.type, b.palette), seed: (b.seed ?? i + 1) % 97 + x * 3, m: base.clone().multiply(local.makeRotationY(turn).setPosition(x, y, z)) })
      })
      for (const [name, list] of Object.entries(bins)) { const mesh = batch(name, list.length, name !== 'beachset_body'); list.forEach((e, i) => put(mesh, i, e.m, e.c, e.seed)); mesh.computeBoundingSphere(); group.add(mesh) }
      group.userData.dispose = () => group.children.forEach(m => m.dispose()) // frees this layout only; shared parts stay loaded
      return group
    },
    // A whole city with level of detail: full buildings nearby, one light stretched piece each further away, street life only close up.
    city(layout, { detail = 1 } = {}) {
      const group = new THREE.Group(), q = new THREE.Quaternion(), base = new THREE.Matrix4(), local = new THREE.Matrix4(), size = new THREE.Vector3(), bins = {}, count = {}
      const items = layout.map((b, i) => {
        const s = b.scale ?? 1, at = new THREE.Vector3(...b.at), seed = (b.seed ?? i + 1) % 97, c = tint(b.type, b.palette), pieces = plan(b)
        base.compose(at, q.setFromAxisAngle(axis, (b.turn ?? 0) * Math.PI / 180), size.set(s, s * (b.stretch ?? 1), s))
        const near = pieces.map(([name, x, y, z, turn]) => ({ name, seed: seed + x * 3, m: base.clone().multiply(local.makeRotationY(turn).setPosition(x, y, z)) })), h = Math.max(...pieces.map(([name, , y]) => y + parts[name].height))
        const F = FAR[b.type], far = !F ? null : (r => Array.isArray(r[0]) ? r : [r])(F(b, h)).map(([name, w, d, x = 0]) => ({ name, seed: seed + x, m: base.clone().multiply(local.makeScale(w, h / parts[name].height, d).setPosition(x, 0, 0)) }))
        for (const p of near) count[p.name] = (count[p.name] ?? 0) + 1; for (const p of far ?? []) count[p.name] = (count[p.name] ?? 0) + 1
        return { c, near, far, at, h, reach: (REACH[b.type] ?? 30) * detail, r: ['bridge', 'wharf', 'warehouse', 'pavilion'].includes(b.type) ? (b.type === 'bridge' ? 45 : 8) : 2, thing: THINGS.includes(b.type) && !['bridge', 'skytower', 'yacht'].includes(b.type) }
      })
      for (const [name, n] of Object.entries(count)) { const mesh = bins[name] = batch(name, n, name !== 'beachset_body'); mesh.frustumCulled = false; group.add(mesh) }
      const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), last = new THREE.Matrix4(), ball = new THREE.Sphere(); last.elements[0] = NaN
      group.userData.update = camera => {
        pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); if (pv.equals(last)) return false
        last.copy(pv); frustum.setFromProjectionMatrix(pv); for (const k in bins) bins[k].count = 0
        for (const e of items) {
          const d = e.at.distanceTo(camera.position), full = d < e.reach; if (e.thing && !full) continue
          ball.center.copy(e.at); ball.center.y += e.h / 2; ball.radius = e.r + e.h * (e.thing ? 1 : 2.2) // generous, so long shadows from just out of frame stay
          if (!frustum.intersectsSphere(ball)) continue
          for (const p of full || !e.far ? e.near : e.far) { const b = bins[p.name]; put(b, b.count++, p.m, e.c, p.seed) }
        }
        for (const k in bins) { bins[k].instanceMatrix.needsUpdate = true; bins[k].userData.data.needsUpdate = true; bins[k].visible = bins[k].count > 0 }
        return true
      }
      return group
    },
    // Plants and grass: rows of [type, x, y, z, turn, scale, palette]. Only those in view are drawn; distant trees use light versions.
    field(rows, { far = 48, limit = Infinity, cast = true } = {}) {
      const group = new THREE.Group(), q = new THREE.Quaternion(), bins = {}, count = {}, frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), ball = new THREE.Sphere(), last = new THREE.Matrix4(); last.elements[0] = NaN
      const items = rows.map((r, i) => ({ type: r[0], p: new THREE.Vector3(r[1], r[2], r[3]), m: new THREE.Matrix4().compose(new THREE.Vector3(r[1], r[2], r[3]), q.setFromAxisAngle(axis, r[4] * Math.PI / 180), new THREE.Vector3(r[5], r[5], r[5])), c: tint(r[0], r[6]), seed: i % 97, r: r[5] * (cast ? 4 : .6) }))
      for (const e of items) count[e.type] = (count[e.type] ?? 0) + 1
      for (const [t, n] of Object.entries(count)) for (const k of ['tree', 'far']) if (parts[`${t}_${k}`]) { const mesh = bins[`${t}_${k}`] = batch(`${t}_${k}`, n, cast); mesh.frustumCulled = false; group.add(mesh) }
      group.userData.update = camera => {
        pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); if (pv.equals(last)) return false
        last.copy(pv); frustum.setFromProjectionMatrix(pv); for (const k in bins) bins[k].count = 0
        for (const e of items) {
          const d = e.p.distanceTo(camera.position); if (d > limit) continue
          ball.center.copy(e.p); ball.radius = e.r * (cast ? 1.6 : 1); if (!frustum.intersectsSphere(ball)) continue
          const b = (d > far && bins[e.type + '_far']) || bins[e.type + '_tree']; put(b, b.count++, e.m, e.c, e.seed)
        }
        for (const k in bins) { bins[k].instanceMatrix.needsUpdate = true; bins[k].userData.data.needsUpdate = true; bins[k].visible = bins[k].count > 0 }
        return true
      }
      return group
    },
  }
}
