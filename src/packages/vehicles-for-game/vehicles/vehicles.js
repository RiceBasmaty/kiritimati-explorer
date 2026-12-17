// Drivable vehicles and traffic for three.js (r160+): 4x4, five city vehicles and the island moped. Life size, 1 unit = 1 metre.
//   const fleet = await loadVehicles({ jeepUrl, fleetUrl, mopedUrl, patch: hazeIn, lights: false })
//   const car = fleet.spawn('Moped', 'red'); scene.add(car.object)
//   car.animate(dt, { speed, steer, acceleration, sideForce })   // the game moves it, this only animates
//   car.update(dt, { throttle, steer, brake })                   // or let the package drive it
//   car.updateDetail(camera)                                     // close, middle or far model
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

// body, roof
const COMMON = { sand: ['#f0be62', '#fbf4e4'], coral: ['#e8694a', '#fbf4e4'], teal: ['#2f9294', '#fbf4e4'], olive: ['#7d8c4c', '#f3e7cb'], sky: ['#7fb6dd', '#ffffff'], navy: ['#33507f', '#f6efe0'], white: ['#f6f1e6', '#e8694a'], plum: ['#8a5a86', '#fbeedd'] }
const solid = o => Object.fromEntries(Object.entries(o).map(([k, [a]]) => [k, [a, a]]))
export const PAINTS = { Jeep: COMMON, Hatch: solid({ ...COMMON, white: ['#f6f1e6'] }), Sedan: { taxi: ['#f7f2e6', '#f2a03c'], ...solid({ ...COMMON, white: ['#f6f1e6'] }) }, Ute: { ...COMMON, white: ['#f6f1e6', '#f6f1e6'] }, Van: COMMON, Moped: { red: ['#dd4f3f', '#fbf1dc'], teal: ['#2f9294', '#fbf1dc'], sky: ['#7fb6dd', '#ffffff'], sand: ['#f0be62', '#fbf4e4'], green: ['#5f9a62', '#f7eccb'], navy: ['#33507f', '#f6efe0'], coral: ['#f08a5d', '#fff3df'], white: ['#f6f1e6', '#3f8fae'] }, Bus: { blue: ['#3f93cc', '#fff6dc'], yellow: ['#f2b443', '#fff8e8'], coral: ['#e2654a', '#fff6e4'], green: ['#3f9478', '#fff6e4'] } }
export const PART_NAMES = { Roof_Rack: 'Roof rack', Cargo: 'Cargo', Surfboard: 'Surfboard', Snorkel: 'Snorkel', Spare_Wheel: 'Spare wheel', Roof_Box: 'Roof box', Taxi_Sign: 'Taxi sign', Load: 'Load', Surfboards: 'Surfboards', Awning: 'Awning', Bike_Rack: 'Bike rack', Rider: 'Rider', Basket: 'Basket', Crate: 'Crate' }
const HIDDEN = ['Awning', 'Bike_Rack', 'Rider', 'Crate', 'Moped/Surfboard'] // parts that start switched off
// Metres from the camera where the middle and far models take over.
export const DETAIL = { Moped: [22, 60], Jeep: [35, 95], other: [60, 60] }

const Y = new THREE.Vector3(0, 1, 0), EYE = new THREE.Vector3(), AT = new THREE.Vector3(), STAND = .17

export async function loadVehicles({ jeepUrl = null, fleetUrl = null, mopedUrl = null, patch = null, lights: realLights = true } = {}) {
  const loader = new GLTFLoader(), files = await Promise.all([fleetUrl, jeepUrl, mopedUrl].filter(Boolean).map(u => loader.loadAsync(u))), roots = {}
  for (const f of files) for (const o of f.scene.children) roots[o.name] = o
  const solids = {} // collision shapes are data, never drawn
  for (const n in roots) { const c = roots[n].getObjectByName(`${n}_Collision`); if (c) { solids[n] = c.geometry; c.removeFromParent() } }
  const types = Object.keys(roots).filter(n => n !== 'Traffic_Wheel')
  const cv = document.createElement('canvas'); cv.width = 64; cv.height = 128; const g = cv.getContext('2d'); g.filter = 'blur(9px)'; g.fillStyle = '#000'; g.fillRect(14, 16, 36, 96)
  const shade = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), color: '#101426', transparent: true, opacity: .5, depthWrite: false })

  function spawn(type, paint, { lights: ownLights = realLights } = {}) {
    const root = roots[type].clone(true), info = roots[type].userData, pre = type === 'Jeep' ? '' : `${type}_`, mats = {}, get = n => root.getObjectByName(n), bike = info.wheels === 2
    root.position.set(0, 0, 0)
    root.traverse(o => {
      if (!o.isMesh) return
      const m = o.material, glass = m.name === 'Glass'
      mats[m.name] ??= Object.assign(new THREE.MeshLambertMaterial({ name: m.name, color: m.color, emissive: m.emissive, vertexColors: true }), { customProgramCacheKey: () => `vehicle-${glass}-${!!patch}`, onBeforeCompile: s => {
        patch?.(s); if (glass) s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vColor.rgb * .22;')
      } })
      o.material = mats[m.name]; o.castShadow = o.receiveShadow = true
    })
    const chassis = get(`${pre}Chassis`), wheels = bike ? [get('Moped_Wheel_F'), get('Moped_Wheel_R')] : ['FL', 'FR', 'RL', 'RR'].map(w => get(`${pre}Wheel_${w}`)), front = bike ? [] : wheels.slice(0, 2), { topSpeed, power, reverseSpeed } = info.drive, heavy = { Bus: .35, Van: 1.2 }[type] ?? 1
    const bars = get('Moped_Steer'), fork = get('Moped_Fork'), stand = get('Moped_Stand')
    for (const w of wheels) w.rotation.order = 'YXZ'
    // Close model and, where they exist, the middle and far ones. They share materials, so paint and lamps always match.
    const close = new THREE.Group(), middle = get(`${type}_Mid`), distant = get(`${type}_Far`), levels = [close, middle ?? close, distant ?? middle ?? close]
    close.add(...chassis.children); chassis.add(close); for (const l of [middle, distant]) if (l) { l.visible = false; chassis.add(l) }
    const under = new THREE.Mesh(new THREE.PlaneGeometry((bike ? .5 : info.bodyWidth) * 1.5, info.bodyLength * 1.27).rotateX(-Math.PI / 2), shade); under.position.y = .025; root.add(under)
    let beam = null; const nose = info.bodyCentre + info.bodyLength / 2
    if (ownLights) { beam = new THREE.SpotLight('#ffe3ad', 0, 0, .5, .7, 1.2); const aim = new THREE.Object3D(); beam.position.set(0, .95, nose); aim.position.set(0, -.4, nose + 12); beam.target = aim; chassis.add(beam, aim) }
    let speed = 0, steer = 0, pitch = 0, pv = 0, roll = 0, rv = 0, spin = 0, lights = false, braking = false, t = 0, parked = false, down = 0, detail = 0
    const glow = () => { mats.Headlight.emissive.set(lights ? '#ffe9bf' : '#1c1c1a'); mats.Taillight.emissive.set(braking ? '#ff3a2e' : lights ? '#8e1a16' : '#240505') }
    // Rider's hands stay on the grips while the bars turn.
    const arms = bike ? ['L', 'R'].map(s => { const arm = get(`Rider_Arm_${s}`), hand = new THREE.Vector3(), q = new THREE.Vector3(), grip = get(`Grip_${s}`), place = v => v.copy(grip.position).applyAxisAngle(Y, bars.rotation.y).applyQuaternion(fork.quaternion).add(fork.position).sub(arm.position); place(hand); const l = hand.length(); hand.normalize(); return () => { const d = place(q).length(); arm.quaternion.setFromUnitVectors(hand, q.divideScalar(d)); arm.scale.setScalar(d / l) } }) : []
    function pose(dt, acc, side, brake) { // everything that moves within the vehicle; never its place or heading
      t += dt; spin = (spin + speed * dt / info.wheelRadius) % (Math.PI * 2)
      for (const w of wheels) w.rotation.x = spin
      if (bike) {
        const lean = parked ? -STAND : -Math.atan(THREE.MathUtils.clamp(side, -6.5, 6.5) / 9.81), wait = !parked && Math.abs(speed) < .4 && car.hasPart('Rider') ? -.035 : 0 // leans into the bend; parked, it rests on its stand
        bars.rotation.y = parked ? .42 : steer; for (const f of arms) f()
        roll += (lean + wait - roll) * Math.min(1, dt * (parked ? 9 : 7)); pitch += (THREE.MathUtils.clamp(-acc * .0035, -.02, .025) - pitch) * Math.min(1, dt * 8)
        down += ((parked ? 1 : 0) - down) * Math.min(1, dt * 8); stand.rotation.x = (1 - down) * 1.25
        chassis.rotation.set(pitch, 0, roll); chassis.position.y = parked ? 0 : Math.sin(t * 41) * .0011 + Math.sin(t * 13 + spin) * .004 * Math.min(1, Math.abs(speed) / 6)
      } else {
        for (const w of front) w.rotation.y = steer
        pv += ((-acc * .0055 * heavy - pitch) * 95 - pv * 11) * dt; pitch += pv * dt; rv += ((THREE.MathUtils.clamp(side, -9, 9) * .0085 * heavy - roll) * 80 - rv * 10) * dt; roll += rv * dt // springy body: dives, squats and leans
        chassis.rotation.set(pitch, 0, roll); chassis.position.y = Math.sin(t * 34) * .0018 + Math.sin(t * 11 + spin) * .006 * Math.min(1, Math.abs(speed) / 8)
      }
      if (brake !== braking) { braking = brake; glow() }
    }
    const car = {
      type, object: root, chassis, info, materials: mats, paints: PAINTS[type], parts: info.parts, collision: solids[type],
      get speed() { return speed }, set speed(v) { speed = v }, get lights() { return lights }, get detail() { return detail }, get parked() { return parked },
      setPaint(p) { const [a, b] = PAINTS[type][p] ?? (Array.isArray(p) ? p : [p, p]); mats.Paint.color.set(a); mats.Roof?.color.set(b) },
      setPart(name, on) {
        const show = (n, v) => { get(n).visible = v; for (const l of ['Mid', 'Far']) { const m = get(`${type}_${l}_${n}`); if (m) m.visible = v } }; show(name, on)
        if (type !== 'Jeep') return; if (name === 'Roof_Rack' && !on) { show('Cargo', false); show('Surfboard', false) } if (on && (name === 'Cargo' || name === 'Surfboard')) show('Roof_Rack', true)
      },
      hasPart: name => get(name).visible,
      setLights(on) { lights = on; if (beam) beam.intensity = on ? 320 * root.scale.x ** 1.2 : 0; glow() },
      setParked(on) { parked = bike && on }, // moped only: side stand down, bars turned
      // 0 close, 1 middle, 2 far. Vehicles without a middle model keep the close one at 1.
      setDetail(n) { detail = n; const l = levels[n]; for (const m of new Set(levels)) m.visible = m === l; if (!bike) for (const w of wheels) w.visible = l === close },
      updateDetail(camera, [mid, far] = DETAIL[type] ?? DETAIL.other) { const d = camera.getWorldPosition(EYE).distanceTo(root.getWorldPosition(AT)), k = detail ? .94 : 1, n = d > far * (detail === 2 ? .94 : 1) ? 2 : d > mid * k ? 1 : 0; if (n !== detail) car.setDetail(n); return n },
      // The game owns position, heading and speed. speed m/s (minus = reverse), steer = front wheel angle in radians (+ left),
      // acceleration m/s² along the vehicle, sideForce m/s² (+ towards its left, as in a left bend). Nothing here is fed back.
      animate(dt, { speed: v = 0, steer: angle = 0, acceleration = 0, sideForce = 0, brake = acceleration * Math.sign(v) < -1.2 } = {}) { speed = v; steer = angle; pose(dt, THREE.MathUtils.clamp(acceleration, -14, 10), sideForce, !!brake) },
      update(dt, { throttle = 0, steer: want = 0, brake = 0, move = true } = {}) {
        if (!move) return car.animate(dt, { speed, steer: want * (type === 'Bus' ? .72 : .56), brake: brake > 0 }) // keeps the speed you set
        const s = root.scale.x, was = speed, against = throttle * speed < -.2, stop = Math.max(brake, against ? 1 : 0)
        if (throttle && !against) speed += throttle * power * (1 - Math.abs(speed) / (throttle > 0 ? topSpeed : reverseSpeed)) * dt
        speed -= Math.sign(speed) * Math.min(Math.abs(speed), (stop * (bike ? 9 : 17) * Math.min(1, heavy + .25) + (throttle ? 0 : bike ? 1.6 : 2.6)) * dt)
        steer += (want * (type === 'Bus' ? .72 : .56) / (1 + Math.abs(speed) * (bike ? .42 : .055)) - steer) * Math.min(1, dt * 7)
        const turn = speed * Math.tan(steer) / info.wheelBase; root.rotation.y += turn * dt; root.position.x += Math.sin(root.rotation.y) * speed * s * dt; root.position.z += Math.cos(root.rotation.y) * speed * s * dt
        pose(dt, dt > 0 ? THREE.MathUtils.clamp((speed - was) / dt, -14, 10) : 0, turn * speed, stop > 0 && Math.abs(was) > .1)
      },
    }
    for (const p of info.parts) if (HIDDEN.includes(p) || HIDDEN.includes(`${type}/${p}`) || (p === 'Taxi_Sign' && (paint ?? 'taxi') !== 'taxi')) car.setPart(p, false)
    if (bike) stand.rotation.x = 1.25; car.setPaint(paint ?? Object.keys(PAINTS[type])[0]); glow(); return car
  }

  // ---- traffic: every vehicle of a type is one draw call, all wheels together are one more
  const KIND = { Trim: 0, Paint: 1, Roof: 2, Headlight: 3, Taillight: 4, Glass: 5 }, night = { value: 0 }
  const paintMat = new THREE.MeshLambertMaterial({ vertexColors: true }); paintMat.customProgramCacheKey = () => `traffic-${!!patch}`
  paintMat.onBeforeCompile = s => {
    patch?.(s); s.uniforms.uNightV = night
    s.vertexShader = 'attribute vec2 aWhat; attribute vec3 iPaint, iRoof; attribute vec2 iState; varying vec3 vBody; varying float vKind, vBrake;\n' + s.vertexShader
      .replace('#include <color_vertex>', '#include <color_vertex>\n vKind = aWhat.x; vBrake = iState.y; vBody = aWhat.x > .5 && aWhat.x < 1.5 ? iPaint : aWhat.x > 1.5 && aWhat.x < 2.5 ? iRoof : vec3(1.);')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n if (aWhat.y > .5 && mod(floor(iState.x / exp2(aWhat.y - 1.) + .01), 2.) < .5) transformed = vec3(0.);')
    s.fragmentShader = 'uniform float uNightV; varying vec3 vBody; varying float vKind, vBrake;\n' + s.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= vBody;')
      .replace('#include <emissivemap_fragment>', `if (vKind > 4.5) totalEmissiveRadiance += vColor.rgb * mix(.22, .1, uNightV);
        else if (vKind > 3.5) totalEmissiveRadiance += vec3(1., .09, .05) * max(.04 + .3 * uNightV, vBrake * .95); else if (vKind > 2.5) totalEmissiveRadiance += vec3(1., .82, .52) * (.03 + .95 * uNightV);`)
  }
  function bake(meshes) { // flattens a vehicle into one geometry; [mesh, part number]
    const P = [], N = [], C = [], W = [], c = new THREE.Color()
    for (const [m, part] of meshes) {
      const geo = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.userData.flat ?? ONE), a = geo.attributes, k = KIND[m.material.name], own = k === 0 || k === 3 || k === 4 || k === 5
      for (let i = 0; i < a.position.count; i++) { P.push(a.position.getX(i), a.position.getY(i), a.position.getZ(i)); N.push(a.normal.getX(i), a.normal.getY(i), a.normal.getZ(i)); c.setRGB(a.color.getX(i), a.color.getY(i), a.color.getZ(i)); if (own) c.multiply(m.material.color); C.push(c.r, c.g, c.b); W.push(k, part) }
    }
    const geo = new THREE.BufferGeometry(); for (const [n, d, s] of [['position', P, 3], ['normal', N, 3], ['color', C, 3], ['aWhat', W, 2]]) geo.setAttribute(n, new THREE.Float32BufferAttribute(d, s)); return geo
  }
  const ONE = new THREE.Matrix4(), flat = o => { const l = []; o.traverse(m => { if (!m.isMesh) return; const x = new THREE.Matrix4(); for (let n = m; n && !roots[n.name]; n = n.parent) { n.updateMatrix(); x.premultiply(n.matrix) } m.userData.flat = x; l.push(m) }); return l }

  function traffic({ paths, parked = [], scale = 1, ground = 0, near = 110, far = 560 }) {
    const u = scale / .11, group = new THREE.Group(), cars = [], col = new THREE.Color(), rgb = (type, p) => (PAINTS[type][p] ?? Object.values(PAINTS[type])[0]).map(h => col.set(h).toArray())
    const make = (type, paint, parts = []) => ({ type, info: roots[type].userData, paint: rgb(type, paint), mask: parts.reduce((n, p) => n + 2 ** roots[type].userData.parts.indexOf(p), 0), pos: new THREE.Vector3(), yaw: 0, pitch: 0, size: 1, spin: 0, steer: 0, v: 0, brake: 0 })
    const lanes = paths.map(p => {
      const L = [0]; for (let i = 1; i < p.points.length; i++) L.push(L[i - 1] + p.points[i].distanceTo(p.points[i - 1]))
      const lane = { ...p, L, length: L.at(-1), cars: [] }
      p.cars.forEach(([type, paint, parts], i) => { const c = make(type, paint, parts); c.s = lane.length * (i + .5) / p.cars.length; c.cruise = (type === 'Bus' ? .8 : .95 + (i * .37 % 1) * .3) * (p.speed ? p.speed : 1) * u; c.v = c.cruise; lane.cars.push(c); cars.push(c) }); return lane
    })
    for (const [type, paint, x, z, deg, parts] of parked) { const c = make(type, paint, parts); c.pos.set(x, ground, z); c.yaw = deg * Math.PI / 180; c.still = true; cars.push(c) }
    const at = (lane, s, out) => { s = lane.loop ? (s % lane.length + lane.length) % lane.length : THREE.MathUtils.clamp(s, 0, lane.length); let a = 0, b = lane.L.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (lane.L[m] <= s) a = m; else b = m } return out.lerpVectors(lane.points[a], lane.points[b], (s - lane.L[a]) / (lane.L[b] - lane.L[a] || 1)) }
    const inst = (geo, n, mat) => { const m = new THREE.InstancedMesh(geo, mat, n); for (const [k, s] of [['iPaint', 3], ['iRoof', 3], ['iState', 2]]) geo.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(n * s), s).setUsage(THREE.DynamicDrawUsage)); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.count = 0; group.add(m); return m }
    const used = [...new Set(cars.map(c => c.type))], full = {}, lite = {}
    for (const t of used) {
      const n = cars.filter(c => c.type === t).length, pre = t === 'Jeep' ? '' : `${t}_`, parts = roots[t].userData.parts, partOf = m => { for (let n = m; n && n !== roots[t]; n = n.parent) { const i = parts.findIndex(p => n.name === p || n.name === `${t}_Far_${p}`); if (i >= 0) return i + 1 } return 0 }, body = flat(roots[t].getObjectByName(`${pre}Chassis`)).filter(m => m.name !== 'Moped_Stand').map(m => [m, partOf(m)])
      full[t] = inst(bake(body), n, paintMat); const f = roots[t].getObjectByName(`${t}_Far`); lite[t] = f ? inst(bake(flat(f).map(m => [m, partOf(m)])), n, paintMat) : full[t]
    }
    const wheels = inst(bake(flat(roots.Traffic_Wheel).map(m => [m, 0])), cars.length * 4, paintMat)
    const a = new THREE.Vector3(), b = new THREE.Vector3(), M = new THREE.Matrix4(), W = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(0, 0, 0, 'YXZ'), S = new THREE.Vector3(), F = new THREE.Frustum(), ball = new THREE.Sphere()
    const put = (mesh, m, c) => { const i = mesh.count++, g = mesh.geometry.attributes; mesh.setMatrixAt(i, m); g.iPaint.array.set(c.paint[0], i * 3); g.iRoof.array.set(c.paint[1], i * 3); g.iState.array[i * 2] = c.mask; g.iState.array[i * 2 + 1] = c.brake }
    return {
      group, cars,
      // Solid boxes near a point, for the player's collisions: { x, z, w, d, c, s } with half sizes.
      boxes: (p, r = 2 * u) => cars.filter(c => c.pos.distanceToSquared(p) < r * r).map(c => ({ x: c.pos.x, z: c.pos.z, w: c.info.bodyWidth * scale / 2, d: c.info.bodyLength * scale / 2, c: Math.cos(c.yaw), s: Math.sin(c.yaw) })),
      update(dt, camera, { night: n = 0, avoid = [] } = {}) {
        night.value = n
        for (const lane of lanes) lane.cars.forEach((c, i) => {
          const len = c.info.length * scale; let gap = Infinity
          for (let j = 1; j <= (lane.loop ? lane.cars.length - 1 : i < lane.cars.length ? lane.cars.length - 1 : 0); j++) { const o = lane.cars[(i + j) % lane.cars.length]; let d = o.s - c.s; if (d < 0) d += lane.length; gap = Math.min(gap, d - (len + o.info.length * scale) / 2) }
          for (const p of avoid) { const dx = p.x - c.pos.x, dz = p.z - c.pos.z, f = dx * Math.sin(c.yaw) + dz * Math.cos(c.yaw), side = Math.abs(dx * Math.cos(c.yaw) - dz * Math.sin(c.yaw)); if (f > 0 && side < .27 * u && Math.abs(p.y - c.pos.y) < .5 * u) gap = Math.min(gap, f - len / 2 - .28 * u) }
          at(lane, c.s + .55 * u, b); const bend = c.s > 0 ? Math.abs(Math.atan2(Math.sin(Math.atan2(b.x - c.pos.x, b.z - c.pos.z) - c.yaw), Math.cos(Math.atan2(b.x - c.pos.x, b.z - c.pos.z) - c.yaw))) : 0
          const want = Math.min(c.cruise * (bend > .12 ? .55 : 1), Math.max(0, (gap - .12 * u) * 1.6)), dv = THREE.MathUtils.clamp(want - c.v, -2.6 * u * dt, .6 * u * dt)
          c.brake += ((dv < -.5 * u * dt || c.v < .02 * u ? 1 : 0) - c.brake) * Math.min(1, dt * 12); c.v = Math.max(0, c.v + dv); c.s += c.v * dt; if (c.s >= lane.length) c.s -= lane.length
          const h = c.info.wheelBase * scale / 2; at(lane, c.s + h, a); at(lane, c.s - h, b); c.pos.copy(a).add(b).multiplyScalar(.5); const yaw = Math.atan2(a.x - b.x, a.z - b.z)
          at(lane, c.s + h * 2.4, S); c.steer = THREE.MathUtils.clamp(Math.atan2(Math.sin(Math.atan2(S.x - a.x, S.z - a.z) - yaw), Math.cos(Math.atan2(S.x - a.x, S.z - a.z) - yaw)) * 1.2, -.55, .55)
          c.yaw = yaw; c.pitch = -Math.atan2(a.y - b.y, Math.hypot(a.x - b.x, a.z - b.z)); c.spin += c.v * dt / (c.info.wheelRadius * scale); c.size = lane.loop ? 1 : THREE.MathUtils.clamp(Math.min(c.s - h, lane.length - c.s - h) / (.7 * u), .001, 1)
        })
        F.setFromProjectionMatrix(M.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)); for (const m of group.children) m.count = 0
        for (const c of cars) {
          const d = c.pos.distanceTo(camera.position); if (d > far) continue; ball.center.copy(c.pos); ball.radius = 2.5 * u; if (!F.intersectsSphere(ball)) continue
          const k = scale * c.size; M.compose(c.pos, Q.setFromEuler(E.set(c.pitch, c.yaw, c.info.wheels === 2 ? -Math.atan(THREE.MathUtils.clamp((c.v / scale) ** 2 * Math.tan(c.steer) / c.info.wheelBase, -6, 6) / 9.81) : 0)), S.setScalar(k)); put(d < near ? full[c.type] : lite[c.type], M, c)
          if (d < near * 2.2 && c.info.wheels !== 2) for (const [sx, ax] of [[1, 1], [-1, 1], [1, 0], [-1, 0]]) { const r = c.info.wheelRadius; W.compose(a.set(sx * c.info.track, r, ax ? c.info.frontAxle : c.info.rearAxle), Q.setFromEuler(E.set(c.spin, ax ? c.steer : 0, 0)), S.set(c.info.wheelWidth, r, r)).premultiply(M); put(wheels, W, c) }
        }
        for (const m of group.children) { m.visible = m.count > 0; m.instanceMatrix.needsUpdate = true; for (const k of ['iPaint', 'iRoof', 'iState']) m.geometry.attributes[k].needsUpdate = true }
      },
    }
  }
  return { types, spawn, traffic }
}

// Closed route with rounded corners, from [x, z] corner points.
export function loopRoute(corners, radius, y) {
  const out = [], n = corners.length, v = ([x, z]) => new THREE.Vector3(x, y, z)
  for (let i = 0; i < n; i++) {
    const p = v(corners[i]), a = v(corners[(i + n - 1) % n]).sub(p).normalize(), b = v(corners[(i + 1) % n]).sub(p).normalize(), o = p.clone().addScaledVector(a, radius).addScaledVector(b, radius)
    for (let k = 0; k <= 8; k++) { const t = k / 8 * Math.PI / 2; out.push(o.clone().addScaledVector(b, -radius * Math.cos(t)).addScaledVector(a, -radius * Math.sin(t))) }
  }
  out.push(out[0].clone()); return out
}
