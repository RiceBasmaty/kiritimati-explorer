// All seven vehicles on a plain floor, with a small traffic loop. Serve the parent folder (npx serve) and open /example/.
import * as THREE from 'three'
import { loadVehicles, loopRoute } from '../vehicles/vehicles.js'
const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.toneMapping = THREE.NeutralToneMapping; renderer.shadowMap.enabled = true
renderer.setSize(innerWidth, innerHeight); document.body.append(renderer.domElement)
const scene = new THREE.Scene(); scene.background = new THREE.Color('#a9c6e8')
const sun = new THREE.DirectionalLight('#ffe2b8', 3); sun.position.set(-12, 16, 14); sun.castShadow = true; Object.assign(sun.shadow.camera, { left: -25, right: 25, top: 25, bottom: -25, far: 70 })
const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: '#8c93a8' })); floor.receiveShadow = true
scene.add(sun, new THREE.HemisphereLight('#a8c4ff', '#b59a90', 1.6), floor)
const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, .1, 300); camera.position.set(-9, 9, 27); camera.lookAt(1, 0, 0)
const fleet = await loadVehicles({ mopedUrl: '../vehicles/models/Moped.glb', jeepUrl: '../vehicles/models/Jeep_4x4.glb', fleetUrl: '../vehicles/models/Sydney_Vehicles.glb', lights: false })
const cars = ['Moped', 'Hatch', 'Jeep', 'Sedan', 'Ute', 'Van', 'Bus'].map((type, i) => { const c = fleet.spawn(type); c.object.position.set(-11 + i * 3.3, 0, 0); scene.add(c.object); return c })
const traffic = fleet.traffic({ paths: [{ loop: true, points: loopRoute([[-13, 9], [16, 9], [16, -11], [-13, -11]], 5, 0), cars: [['Moped', 'teal', ['Rider', 'Crate']], ['Jeep', 'sand', ['Roof_Rack', 'Cargo', 'Spare_Wheel']], ['Van', 'coral', ['Surfboards']], ['Sedan', 'taxi', ['Taxi_Sign']]] }] }); scene.add(traffic.group)
cars[0].setPart('Rider', true); for (const c of cars) c.setLights(true) // lamps glow, no real lights
let t = 0; const clock = new THREE.Clock(); renderer.setAnimationLoop(() => { const dt = Math.min(clock.getDelta(), .05); camera.updateMatrixWorld(); t += dt; const speed = 6, steer = Math.sin(t) * .3, turn = speed * Math.tan(steer) / 2.6; for (const c of cars) { c.animate(dt, { speed, steer, acceleration: 0, sideForce: speed * turn }); c.updateDetail(camera) } traffic.update(dt, camera); renderer.render(scene, camera) })
window.sydneyReady = { renderer, fleet, cars, scene }
