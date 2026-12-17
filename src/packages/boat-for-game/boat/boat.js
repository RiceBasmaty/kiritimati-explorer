// Low-poly wooden gaff cutter for three.js (r160+). Life size, 1 unit = 1 metre. Bow faces +Z, port is +X, waterline at y = 0.
//   const boat = await createBoat({ url: 'Sailing_Boat.glb', patch: hazeIn, lights: false }); scene.add(boat.object, boat.wake)
//   boat.animate(dt, { speed, steer, acceleration, sideForce, sails, wind, height })   // the game moves it, this only animates
//   boat.update(dt, { rudder, sails, wind: { angle, strength }, height })               // or let the package sail it
//   boat.updateDetail(camera)                                                           // close, middle or far model
//     steer and rudder -1..1 (+ turns to port, left); sails 0..1 raised; wind.angle = direction the wind blows TOWARDS, radians, 0 = +Z
//     height(x, z) = water surface at a point, in world units
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

// hull, trim and bottom
export const HULLS = { cream: ['#f7f1e2', '#2e8c93'], teal: ['#2f8f92', '#f3e2bd'], navy: ['#2f4c7c', '#d9503f'], coral: ['#e8694a', '#2f4c7c'], sunny: ['#f0b94f', '#2e7f8f'], sage: ['#8fae84', '#8a4a3c'], sky: ['#86bbe0', '#e8694a'] }
// cloth, stripe
export const SAILS = { classic: ['#fbf3de', '#e8694a'], tanbark: ['#b9573c', '#8f3d2e'], sunrise: ['#fbe3b0', '#f09a3c'], ocean: ['#f7f4ea', '#2f7fa8'], rose: ['#f6cfc0', '#c9506a'], plain: ['#ffffff', '#ffffff'] }
// Metres from the camera where the middle and far models take over.
export const DETAIL = [70, 220]
export const PART_NAMES = { Skipper: 'Skipper', Cargo: 'Cargo', Dinghy: 'Dinghy', Awning: 'Cockpit awning', Fenders: 'Fenders' }
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), clamp = THREE.MathUtils.clamp

export async function createBoat({ url, patch = null, topSpeed = 10, lights = true } = {}) {
  const root = (await new GLTFLoader().loadAsync(url)).scene.getObjectByName('Sailing_Boat'), info = root.userData, mats = {}, get = n => root.getObjectByName(n)
  root.rotation.order = 'YXZ'
  const solid = get('Boat_Collision'), collision = solid.geometry; solid.removeFromParent() // data only, never drawn
  // `body` carries sway when the game owns the root. Inside it: the close model and two lighter ones that share its materials.
  const body = new THREE.Group(), close = new THREE.Group(), levels = [close, get('Boat_Mid'), get('Boat_Far')]; body.rotation.order = 'YXZ'
  for (const l of levels.slice(1)) l.visible = false
  close.add(...root.children.filter(o => !levels.includes(o))); body.add(...levels); root.add(body)
  root.traverse(o => {
    if (!o.isMesh) return
    const n = o.material.name, cloth = n.startsWith('Sail')
    mats[n] ??= Object.assign(new THREE.MeshLambertMaterial({ name: n, color: o.material.color, emissive: o.material.emissive, vertexColors: true, side: cloth || n === 'Accent' ? THREE.DoubleSide : THREE.FrontSide }), { customProgramCacheKey: () => `boat-${cloth}-${!!patch}`, onBeforeCompile: s => {
      patch?.(s) // sun glows through the cloth
      if (cloth) s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * .16;')
    } })
    o.material = mats[n]; o.castShadow = o.receiveShadow = true
  })
  // Sail cloth: rest shape, how far each point bellies out, and the live position buffer.
  const cloth = ['Mainsail', 'Jib', 'Staysail'].map(name => {
    const node = get(name), belly = node.userData.belly, meshes = []
    node.traverse(o => { if (!o.isMesh) return; const g = o.geometry = o.geometry.clone(), p = g.attributes.position, w = g.attributes._belly, rest = p.array.slice(); for (let i = 0; i < p.count; i++) rest[i * 3] -= w.getX(i) * belly; o.frustumCulled = false; meshes.push({ g, p, w, rest }) })
    return { name, node, belly, meshes, fill: 0, side: 1, hoist: 1 }
  })
  const boom = get('Boom'), gaff = get('Gaff'), gaffY = gaff.position.y, furled = get('Furled_Sail'), rudder = get('Rudder'), flag = get('Flag')
  const rigs = levels.slice(1).map(l => ['Mainsail', 'Jib', 'Staysail'].map(n => get(`${l.name}_${n}`)))
  let glow = null; if (lights) { glow = new THREE.PointLight('#ffb866', 0, 0, 1.6); glow.position.set(-.5, 2.1, -3.4); body.add(glow) }
  // Wake: a ribbon of foam laid on the water behind the stern, plus a bow wave.
  const N = 46, wp = new Float32Array(N * 4 * 3), wc = new Float32Array(N * 4 * 4).fill(1), idx = []
  for (let i = 0; i < N - 1; i++) for (const k of [0, 1, 2]) { const a = i * 4 + k, b = a + 4; idx.push(a, b, a + 1, b, b + 1, a + 1) }
  const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.BufferAttribute(wp, 3)); wg.setAttribute('color', new THREE.BufferAttribute(wc, 4)); wg.setIndex(idx)
  const wakeMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }), wake = new THREE.Mesh(wg, wakeMat); wake.frustumCulled = false; wake.renderOrder = 2
  const trail = []; let laid = 0
  const flat = () => 0, P = new THREE.Vector3()
  let speed = 0, steer = 0, sails = 1, heel = 0, hv = 0, pitch = 0, y = null, boomA = .4, t = 0, power = 0, lantern = 0, luff = 0, waveR = 0, waveP = 0, detail = 0
  const eye = new THREE.Vector3(), here = new THREE.Vector3()

  function shape(c, fill, flutter) {
    for (const { g, p, w, rest } of c.meshes) {
      const a = p.array, h = Math.max(.02, c.hoist)
      for (let i = 0; i < p.count; i++) { const k = i * 3, b = w.getX(i); a[k] = rest[k] + b * c.belly * fill * 1.15 + flutter * b * .22 * Math.sin(t * 13 + rest[k + 1] * 1.7 + rest[k + 2] * 2.3); a[k + 1] = rest[k + 1] * h; a[k + 2] = rest[k + 2] * (c.name === 'Mainsail' ? 1 : .25 + .75 * h) }
      p.needsUpdate = true; g.computeVertexNormals()
    }
  }
  const api = {
    object: root, wake, info, materials: mats, parts: info.parts, collision,
    get detail() { return detail },
    setDetail(n) { detail = n; levels.forEach((l, i) => { l.visible = i === n }) }, // 0 close, 1 middle, 2 far
    updateDetail(camera, [mid, far] = DETAIL) { const d = camera.getWorldPosition(eye).distanceTo(root.getWorldPosition(here)), n = d > far * (detail === 2 ? .94 : 1) ? 2 : d > mid * (detail ? .94 : 1) ? 1 : 0; if (n !== detail) api.setDetail(n); return n },
    get speed() { return speed }, set speed(v) { speed = v }, // metres per second
    get sails() { return sails }, get power() { return power }, get luffing() { return luff > .5 }, get heel() { return heel },
    setHull(p) { const [a, b] = HULLS[p] ?? p; mats.Paint.color.set(a); mats.Accent.color.set(b) },
    setSails(p) { const [a, b] = SAILS[p] ?? p; mats.Sail.color.set(a); mats.SailAccent.color.set(b) },
    setPart(name, on) { get(name).visible = on; const m = get(`Boat_Mid_${name}`); if (m) m.visible = on }, hasPart: name => get(name).visible,
    setLantern(v) { lantern = v }, // 0 to 1
    setFoam(colour) { wakeMat.color.set(colour) },
    clearWake() { trail.length = 0 },
    // The game owns position, heading, speed and the place on the water. speed m/s, steer -1..1 (+ port), acceleration m/s² along the boat,
    // sideForce m/s² (+ towards port; the boat leans that way, 5 is full lean). Leave sideForce out to lean with the wind instead.
    // `height` places the wake. With `ride: true` the hull also follows that water; leave it out if the game already does this.
    animate(dt, { speed: v = 0, steer: rudderAt = 0, acceleration = 0, sideForce = null, sails: wantSails = 1, wind = { angle: 0, strength: 1 }, height = flat, ride = false } = {}) {
      speed = v; steer += (rudderAt - steer) * Math.min(1, dt * 12); pose(dt, { wantSails, wind, height, ride, acceleration, sideForce, own: false })
    },
    update(dt, { rudder: want = 0, sails: wantSails = 1, wind = { angle: 0, strength: 1 }, height = flat, move = true } = {}) {
      if (!move) return api.animate(dt, { speed, steer: want, sails: wantSails, wind, height, ride: true }) // keeps the speed you set
      pose(dt, { wantSails, wind, height, want, own: true })
    },
  }
  function pose(dt, { wantSails, wind, height, want, own, ride = true, acceleration = 0, sideForce = null }) {
      t += dt; const s = root.scale.x, yaw = root.rotation.y
      sails += clamp(wantSails - sails, -dt * .7, dt * .7)
      // Where the wind comes from, measured from the bow: 0 = head on, PI = from behind, + = over the port side.
      const from = wrap(wind.angle + Math.PI - yaw), off = Math.abs(from), side = from >= 0 ? -1 : 1 // cloth blows to the far side
      const drive = off < .55 ? .12 + .35 * (off / .55) ** 2 : off < 1.9 ? .47 + .53 * Math.sin((off - .55) / 1.35 * Math.PI / 2) : 1 - .22 * (off - 1.9) / 1.24
      power = drive * sails * wind.strength; luff += ((off < .5 ? 1 : 0) - luff) * Math.min(1, dt * 3)
      let turn = 0
      if (own) {
        const goal = topSpeed * power; speed += (goal - speed) * Math.min(1, dt * (goal > speed ? .32 : .42))
        steer += (want - steer) * Math.min(1, dt * 4); turn = steer * (.16 + .5 * Math.min(1, Math.abs(speed) / 5)) * (1 - .25 * Math.min(1, speed / topSpeed))
        root.rotation.y += turn * dt; root.position.x += Math.sin(root.rotation.y) * speed * s * dt; root.position.z += Math.cos(root.rotation.y) * speed * s * dt
      }
      rudder.rotation.y = -steer * .6
      // Boom: sheeted in close to the wind, let out downwind; swings across when the wind changes side.
      const out = side * (off < .5 ? .1 : .16 + .62 * clamp((off - .5) / 2.3, 0, 1)); boomA += (out - boomA) * Math.min(1, dt * 2.6); boom.rotation.y = -boomA
      for (const c of cloth) {
        c.hoist += ((c.name === 'Mainsail' ? sails : clamp(sails * 1.6 - .4, 0, 1)) - c.hoist) * Math.min(1, dt * 4)
        const full = side * (1 - luff * .85) * (.55 + .45 * Math.min(1.2, wind.strength)); c.fill += (full - c.fill) * Math.min(1, dt * 3.2); c.node.visible = c.hoist > .06; if (c.node.visible && !detail) shape(c, c.fill, luff * .9 + .07)
        if (c.name !== 'Mainsail') c.node.rotation.y = -clamp(boomA, -.75, .75) * .55
      }
      levels.slice(1).forEach((l, i) => { if (l.visible) rigs[i].forEach((o, k) => { const c = cloth[k]; o.rotation.y = k ? c.node.rotation.y : boom.rotation.y; o.scale.set(Math.sign(c.fill || 1) * Math.max(.06, Math.abs(c.fill)), Math.max(.03, c.hoist), k ? .25 + .75 * Math.max(.02, c.hoist) : 1) }) })
      const h = cloth[0].hoist; gaff.position.y = .22 + (gaffY - .22) * h; gaff.rotation.x = -(1 - h) * .55; furled.visible = h < .3; furled.scale.set(1, 1 - h, 1); furled.scale.x = 1 - h
      flag.rotation.y = wrap(wind.angle - root.rotation.y) + Math.PI + Math.sin(t * 5) * .16
      // Ride the water: sample it under bow, stern and both sides.
      const sn = Math.sin(root.rotation.y), cs = Math.cos(root.rotation.y), L = 3.1 * s, B = 1.1 * s, X = root.position.x, Z = root.position.z
      const hb = height(X + sn * L, Z + cs * L), ha = height(X - sn * L, Z - cs * L), hp = height(X + cs * B, Z - sn * B), hs = height(X - cs * B, Z + sn * B), k = Math.min(1, dt * 7)
      const hm = (hb + ha + hp + hs) / 4; y = y === null ? hm : y + (hm - y) * k; waveP += (-Math.atan2(hb - ha, 2 * L) * .8 - waveP) * k; waveR += (Math.atan2(hp - hs, 2 * B) * .5 - waveR) * k
      const lean = sideForce !== null ? clamp(sideForce * .06, -.3, .3) : side * .3 * power * Math.sin(Math.min(off, 2.6)) + turn * speed * .012; hv += ((lean - heel) * 9 - hv * 4.2) * dt; heel += hv * dt
      pitch += (-.035 * Math.min(1, speed / topSpeed) - clamp(acceleration * .012, -.05, .05) - pitch) * Math.min(1, dt)
      const bob = Math.sin(t * 1.3) * .03, tilt = pitch + Math.sin(t * 1.1) * .012, rock = Math.sin(t * .9) * .014 - heel
      if (own) { root.position.y = y + bob * s; root.rotation.x = waveP + tilt; root.rotation.z = waveR + rock; body.position.y = 0; body.rotation.set(0, 0, 0) }
      else { body.position.y = bob + (ride ? (y - root.position.y) / s : 0); body.rotation.set((ride ? waveP : 0) + tilt, 0, (ride ? waveR : 0) + rock) }
      mats.Lantern.emissive.setRGB(.3 + .7 * lantern, .2 + .5 * lantern, .08 + .22 * lantern); if (glow) glow.intensity = lantern * 26 * s ** 1.6
      // Wake
      laid += Math.abs(speed) * s * dt
      for (const p of trail) p.age += dt
      if (laid > .62 * s || !trail.length) { laid = 0; trail.unshift({ x: X - sn * 3.2 * s, z: Z - cs * 3.2 * s, sn, cs, age: 0, v: Math.min(1, speed / 6) }); if (trail.length > N - 1) trail.pop() }
      const now = { x: X - sn * 3.2 * s, z: Z - cs * 3.2 * s, sn, cs, age: 0, v: Math.min(1, speed / 6) }
      for (let i = 0; i < N; i++) {
        const p = i === 0 ? now : trail[Math.min(i - 1, trail.length - 1)], w = (.62 + p.age * .8) * s * (.5 + .5 * p.v), e = w + (.5 + p.age * .3) * s, f = (i >= trail.length ? 0 : 1) * p.v * Math.max(0, 1 - i / (N - 2)) * Math.exp(-p.age * .24)
        ;[-e, -w, w, e].forEach((d, j) => { const n = (i * 4 + j) * 3, x = p.x + p.cs * d, z = p.z - p.sn * d; wp[n] = x; wp[n + 1] = height(x, z) + .09 * s; wp[n + 2] = z; wc[(i * 4 + j) * 4 + 3] = f * (j === 0 || j === 3 ? 0 : .78) })
      }
      wg.attributes.position.needsUpdate = wg.attributes.color.needsUpdate = true; wake.visible = trail.length > 2
  }
  for (const p of ['Awning', 'Fenders']) api.setPart(p, false)
  return api
}

// Exact height of the Sydney harbour water, matching its moving facets: height = waterSampler(sydney.harbour.water[0], time)
// If the game enlarges the harbour, pass that factor as `scale`, so heights come back in metres.
// `time` is the { value } clock the water shader uses (air.uTime in sydney-scene.js).
export function waterSampler(mesh, time, scale = 1) {
  if (scale !== 1) { const one = waterSampler(mesh, time); return (x, z) => one(x / scale, z / scale) * scale }
  const p = (mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry).attributes.position.array, cells = Math.round(Math.sqrt(p.length / 18)), size = Math.max(...Array.from({ length: p.length / 3 }, (_, i) => p[i * 3])) * 2, cell = size / cells, o = mesh.position
  const wave = (x, z) => { const t = time.value; return (Math.sin(x * 1.3 + t * .8) * .045 + Math.sin(z * 1.7 - t * .65 + x) * .045 + Math.sin((x - z) * 2.9 + t * .5) * .03) * (1 - THREE.MathUtils.smoothstep(Math.hypot(x, z), 34, 50)) }
  return (X, Z) => {
    const x = X - o.x, z = Z - o.z, cx = Math.floor((x + size / 2) / cell), cz = Math.floor((z + size / 2) / cell)
    for (const dz of [0, -1, 1]) for (const dx of [0, -1, 1]) {
      const a = cx + dx, b = cz + dz; if (a < 0 || b < 0 || a >= cells || b >= cells) continue
      for (let t = 0; t < 2; t++) {
        const i = ((b * cells + a) * 2 + t) * 9, x0 = p[i], z0 = p[i + 2], x1 = p[i + 3], z1 = p[i + 5], x2 = p[i + 6], z2 = p[i + 8], d = (z1 - z2) * (x0 - x2) + (x2 - x1) * (z0 - z2), u = ((z1 - z2) * (x - x2) + (x2 - x1) * (z - z2)) / d, v = ((z2 - z0) * (x - x2) + (x0 - x2) * (z - z2)) / d
        if (u >= -1e-4 && v >= -1e-4 && u + v <= 1.0001) return o.y + u * wave(x0, z0) + v * wave(x1, z1) + (1 - u - v) * wave(x2, z2)
      }
    }
    return o.y - .04
  }
}
