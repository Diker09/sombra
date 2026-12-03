import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

const OLIVE = 0x6e8b2a, OLIVE_DARK = 0x37441a;   // brazo en verde oliva; servos en oliva oscuro

/** Dibuja dos copias del brazo a partir de robot.json (cinemática del modelo MuJoCo):
 *  'real' (sólida, verde oliva) y 'ordered' (fantasma violeta). Solo recibe ángulos en radianes del modelo. */
export class ArmViewer {
  constructor(host) {
    this.host = host;
    this.r = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.r.setPixelRatio(Math.min(devicePixelRatio, 2));
    host.prepend(this.r.domElement);
    this.scene = new THREE.Scene();
    THREE.Object3D.DEFAULT_UP.set(0, 0, 1);              // MuJoCo usa Z hacia arriba
    this.cam = new THREE.PerspectiveCamera(38, 1, 0.01, 5);
    this.cam.up.set(0, 0, 1); this.cam.position.set(0.9, 0.44, 0.66);
    this.ctl = new OrbitControls(this.cam, this.r.domElement);
    this.ctl.target.set(0, -0.05, 0.24); this.ctl.enableDamping = true; this.ctl.update();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a80, 2.2));
    const key = new THREE.DirectionalLight(0xffffff, 2.8); key.position.set(1, -0.6, 2); this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xb9b0ff, 0.8); rim.position.set(-1, 1, 0.5); this.scene.add(rim);
    this.ghostMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.26, depthWrite: false });
    new ResizeObserver(() => this.resize()).observe(host); this.resize();
  }
  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.r.setSize(w, h, false); this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
  }
  /** Colores de la escena según el tema (variables CSS). */
  setTheme({ pri, line, muted }) {
    this.ghostMat.color.set(pri);
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); this.grid.material.dispose(); }
    this.grid = new THREE.GridHelper(0.8, 16, muted, line); this.grid.rotation.x = Math.PI / 2; this.scene.add(this.grid);
  }

  async load(url, robot) {
    const geo = {}, loader = new STLLoader();
    const names = new Set(); (function w(b) { b.geoms.forEach(g => names.add(g.mesh)); b.children.forEach(w); })(robot.root);
    await Promise.all([...names].map(async n => { geo[n] = await loader.loadAsync(url + n); geo[n].computeVertexNormals(); }));
    const olive = new THREE.MeshStandardMaterial({ color: OLIVE, roughness: 0.55, metalness: 0.08 });
    const dark = new THREE.MeshStandardMaterial({ color: OLIVE_DARK, roughness: 0.45, metalness: 0.15 });
    this.models = {
      real: this.build(robot.root, geo, g => (g.rgba[0] < 0.5 ? dark : olive)),   // motores (negros en el XML) -> oliva oscuro
      ordered: this.build(robot.root, geo, () => this.ghostMat),
    };
    Object.values(this.models).forEach(m => { m.root.visible = false; this.scene.add(m.root); });
  }
  build(spec, geo, mat) {
    const joints = [];
    const mk = b => {
      const n = new THREE.Object3D(); n.position.set(...b.pos);
      const [w, x, y, z] = b.quat_wxyz; const q = new THREE.Quaternion(x, y, z, w);   // MuJoCo: w x y z
      n.quaternion.copy(q);
      if (b.joint) joints.push({ node: n, base: q, axis: new THREE.Vector3(...b.joint.axis) });
      b.geoms.forEach(g => n.add(new THREE.Mesh(geo[g.mesh], mat(g))));
      b.children.forEach(c => n.add(mk(c)));
      return n;
    };
    return { root: mk(spec), joints };
  }
  /** rad: ángulos del modelo (orden de robot.json) o null = no dibujar (sin dato). */
  setPose(which, rad) {
    const m = this.models?.[which]; if (!m) return;
    m.root.visible = !!rad; if (!rad) return;
    m.joints.forEach((j, i) => { j.node.quaternion.copy(j.base).multiply(new THREE.Quaternion().setFromAxisAngle(j.axis, rad[i])); });
  }
  render() { this.ctl.update(); this.r.render(this.scene, this.cam); }
}
