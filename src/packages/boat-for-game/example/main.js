// The boat on a plain moving sea. Serve the parent folder (npx serve) and open /example/. Left and right steer, up and down set the sails. A switches to the animation-only call. 1, 2 and 3 show the close, middle and far models.
import * as THREE from 'three'
import { createBoat } from '../boat/boat.js'
const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.toneMapping = THREE.NeutralToneMapping; renderer.shadowMap.enabled = true; renderer.setSize(innerWidth, innerHeight); document.body.append(renderer.domElement)
const scene = new THREE.Scene(); scene.background = new THREE.Color('#a9d3e8'); scene.fog = new THREE.Fog('#a9d3e8', 60, 240)
const sun = new THREE.DirectionalLight('#ffe2b8', 3), target = new THREE.Object3D(); sun.castShadow = true; sun.shadow.normalBias = .12; sun.shadow.bias = -.001; sun.shadow.mapSize.set(2048, 2048); sun.target = target; Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, far: 90 }); scene.add(sun, target, new THREE.HemisphereLight('#a8c4ff', '#b59a90', 1.6))
let t = 0; const height = (x, z) => Math.sin(x * .16 + t * .9) * .28 + Math.sin(z * .21 - t * .7) * .24 // the game's own wave function goes here
const geo = new THREE.PlaneGeometry(400, 400, 130, 130).rotateX(-Math.PI / 2), sea = new THREE.Mesh(geo, new THREE.MeshPhongMaterial({ color: '#1f8fb0', flatShading: true })); sea.receiveShadow = true; scene.add(sea)
const boat = await createBoat({ url: '../boat/Sailing_Boat.glb', lights: false }); scene.add(boat.object, boat.wake)
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, .1, 500), keys = {}; addEventListener('keydown', e => { keys[e.key] = 1; if ('123'.includes(e.key)) boat.setDetail(e.key - 1); if (e.key === 'a') own = !own }); addEventListener('keyup', e => { keys[e.key] = 0 })
let sails = 1, own = false; const clock = new THREE.Clock(), k = n => keys[n] ? 1 : 0
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), .05); t += dt; sails = Math.min(1, Math.max(0, sails + (k('ArrowUp') - k('ArrowDown')) * dt * .6))
  const p = geo.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, height(p.getX(i), p.getZ(i))); p.needsUpdate = true
  const wind = { angle: 1.2, strength: 1 }, steer = k('ArrowLeft') - k('ArrowRight')
  if (own) { // the game moves the boat, boat.js only animates
    const q = boat.object, speed = 6; q.rotation.y += steer * .4 * dt; q.position.x += Math.sin(q.rotation.y) * speed * dt; q.position.z += Math.cos(q.rotation.y) * speed * dt; q.position.y = 0; q.rotation.x = q.rotation.z = 0
    boat.animate(dt, { speed, steer, acceleration: 0, sideForce: 3, sails, wind, height, ride: true })
  } else boat.update(dt, { rudder: k('ArrowLeft') - k('ArrowRight'), sails, wind, height })
  const o = boat.object.position, a = boat.object.rotation.y + .5; camera.position.set(o.x - Math.sin(a) * 21, 9, o.z - Math.cos(a) * 21); camera.lookAt(o.x, 3, o.z); target.position.copy(o); sun.position.set(o.x - 22, 32, o.z - 14); renderer.render(scene, camera)
})
window.sydneyReady = { renderer, boat, scene, toggle: () => { own = !own } }
