import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ARENA_HALF_SIZE,
  BENCHES,
  CANOPIES,
  EXTRACTION_POINT,
  FOUNTAIN_POS,
  SMOKE_RADIUS,
  SNIPER_ROOFTOP_POS,
  STREET_LAMPS,
  TERMINALS,
  TERMINALS_REQUIRED,
  TREES,
} from '../shared/arenaConfig.ts';
import {
  animateHumanoidRig,
  buildBenchGroup,
  buildCanopyGroup,
  buildExtractionGroup,
  buildFountainGroup,
  buildHumanoidRig,
  buildStreetLampGroup,
  buildTerminalGroup,
  buildTreeGroup,
  type HumanoidRig,
} from './arenaModels.ts';
import {
  createBuildingFacadeTexture,
  createCobblestoneTexture,
  createConcreteTexture,
  createContactShadowTexture,
} from './textures.ts';
import { soundEngine } from './soundEngine.ts';

export type GraphicsPreset = 'low' | 'medium' | 'high';

export interface GraphicsSettings {
  preset: GraphicsPreset;
  shadows: boolean;
  resolutionScale: number; // 0.6 to 1.0
}

export interface SnapshotNpc {
  id: number;
  x: number;
  z: number;
  rotY: number;
  state: 'walk' | 'idle' | 'sit' | 'phone';
}

export interface SnapshotTerminal {
  id: number;
  progress: number;
  hacked: boolean;
  beingHacked: boolean;
}

export interface SnapshotSmoke {
  id: string;
  x: number;
  z: number;
  expiresAt: number;
}

export interface MatchSnapshot {
  spyArchetypeId: number;
  spyState: {
    x: number;
    z: number;
    rotY: number;
    action: 'idle' | 'walk' | 'sprint' | 'phone' | 'hack' | 'sit';
    stamina: number;
    smokeLeft: number;
    alive: boolean;
    evacProgress: number;
    terminalsHacked: number;
  };
  sniperState: {
    yaw: number;
    pitch: number;
    zoom: 1 | 3 | 6;
    bulletsLeft: number;
    holdingBreath: boolean;
    breathTime: number;
    laserActive: boolean;
    stunUntil: number;
  };
  terminals: SnapshotTerminal[];
  smokes: SnapshotSmoke[];
  npcs: SnapshotNpc[];
}

// Pre-allocated math helpers (Zero GC in render loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _rayDir = new THREE.Vector3();

export class RooftopArenaEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;
  private frameId = 0;
  private disposed = false;
  private clock = new THREE.Clock();

  private keyLight!: THREE.DirectionalLight;
  private lampLights: THREE.PointLight[] = [];
  private fountainWater!: THREE.Mesh;
  private fountainDrops!: THREE.Points;
  private terminalObjs: Array<{
    group: THREE.Group;
    beaconMat: THREE.MeshStandardMaterial;
    screenMat: THREE.MeshStandardMaterial;
  }> = [];
  private sparkParticles!: THREE.Points;
  private extractionRingMat!: THREE.MeshStandardMaterial;

  // Dynamic actors
  private npcRigs: Array<{
    rig: HumanoidRig;
    targetX: number;
    targetZ: number;
    targetRotY: number;
    state: 'walk' | 'idle' | 'sit' | 'phone';
  }> = [];
  private spyRig: HumanoidRig | null = null;
  private currentSpyArchetype = -1;
  private shadowTex: THREE.CanvasTexture;

  // Smoke & laser & muzzle FX
  private smokeMeshes = new Map<string, THREE.Group>();
  private sniperLaserLine!: THREE.Line;
  private sniperMuzzleLight!: THREE.PointLight;
  private impactTracerLine!: THREE.Line;
  private impactTracerFade = 0;
  private muzzleFlashFade = 0;

  // Mode & Camera state
  private mode: 'menu' | 'sniper' | 'spy' = 'menu';
  private graphics: GraphicsSettings = {
    preset: 'medium',
    shadows: true,
    resolutionScale: 1.0,
  };

  // Local client sniper camera & recoil
  public sniperYaw = 0;
  public sniperPitch = -0.42;
  public sniperZoom: 1 | 3 | 6 = 1;
  public holdingBreath = false;
  private recoilPitch = 0;
  private recoilYaw = 0;
  private swayPhase = 0;

  // Local client spy camera & prediction
  public spyCameraYaw = Math.PI;
  public spyCameraPitch = 0.35;
  private spyPos = new THREE.Vector3(0, 0, 10);
  private spyRotY = Math.PI;
  private spyAction: 'idle' | 'walk' | 'sprint' | 'phone' | 'hack' | 'sit' = 'walk';

  private latestSnapshot: MatchSnapshot | null = null;
  private resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, initialGraphics?: GraphicsSettings) {
    this.container = container;
    if (initialGraphics) this.graphics = { ...initialGraphics };

    this.isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl && this.graphics.preset !== 'low',
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const duskSky = new THREE.Color('#141629');
    this.scene.background = duskSky;
    this.scene.fog = new THREE.FogExp2('#141629', 0.0115);

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(60, w / h, 0.15, 240);
    this.applyGraphicsSettings(this.graphics);

    // Procedural Studio Environment Map (RoomEnvironment)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.shadowTex = createContactShadowTexture();
    this.buildLighting();
    this.buildCityAndPlaza();
    this.buildDynamicFx();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.startLoop();
  }

  public applyGraphicsSettings(settings: GraphicsSettings) {
    this.graphics = { ...settings };
    const baseDpr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2);
    const presetScale =
      settings.preset === 'low' ? 0.72 : settings.preset === 'medium' ? 0.9 : 1.0;
    this.renderer.setPixelRatio(
      Math.max(0.5, baseDpr * presetScale * settings.resolutionScale)
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && settings.shadows && settings.preset !== 'low';
    if (this.keyLight) {
      this.keyLight.castShadow = this.renderer.shadowMap.enabled;
    }
    this.handleResize();
  }

  public setMode(mode: 'menu' | 'sniper' | 'spy') {
    this.mode = mode;
    if (mode === 'sniper') {
      this.sniperZoom = 1;
      this.camera.fov = 56;
      this.camera.updateProjectionMatrix();
    } else if (mode === 'spy') {
      this.camera.fov = 62;
      this.camera.updateProjectionMatrix();
    } else {
      this.camera.fov = 52;
      this.camera.updateProjectionMatrix();
    }
  }

  public applySnapshot(snap: MatchSnapshot) {
    this.latestSnapshot = snap;

    // Ensure Spy rig matches round's archetype
    if (this.currentSpyArchetype !== snap.spyArchetypeId || !this.spyRig) {
      if (this.spyRig) {
        this.scene.remove(this.spyRig.group);
      }
      this.currentSpyArchetype = snap.spyArchetypeId;
      this.spyRig = buildHumanoidRig(snap.spyArchetypeId, this.shadowTex, true);
      this.scene.add(this.spyRig.group);
    }

    // Ensure 18 NPC rigs exist
    if (this.npcRigs.length === 0) {
      for (let i = 0; i < 18; i++) {
        const rig = buildHumanoidRig(i % 6, this.shadowTex, i % 2 === 0);
        rig.group.position.set(snap.npcs[i]?.x || 0, 0, snap.npcs[i]?.z || 0);
        this.scene.add(rig.group);
        this.npcRigs.push({
          rig,
          targetX: rig.group.position.x,
          targetZ: rig.group.position.z,
          targetRotY: 0,
          state: 'walk',
        });
      }
    }

    for (let i = 0; i < snap.npcs.length && i < this.npcRigs.length; i++) {
      const n = snap.npcs[i];
      const entry = this.npcRigs[i];
      entry.targetX = n.x;
      entry.targetZ = n.z;
      entry.targetRotY = n.rotY;
      entry.state = n.state;
    }

    // Update Spy target
    this.spyPos.set(snap.spyState.x, 0, snap.spyState.z);
    this.spyRotY = snap.spyState.rotY;
    this.spyAction = snap.spyState.action;
    if (this.spyRig) {
      this.spyRig.group.visible = snap.spyState.alive && this.mode !== 'menu';
    }

    // Sync terminals
    for (const t of snap.terminals) {
      const obj = this.terminalObjs[t.id];
      if (!obj) continue;
      if (t.hacked) {
        obj.beaconMat.color.set('#22c55e');
        obj.beaconMat.emissive.set('#22c55e');
        obj.screenMat.color.set('#22c55e');
        obj.screenMat.emissive.set('#22c55e');
      } else if (t.beingHacked) {
        obj.beaconMat.color.set('#f59e0b');
        obj.beaconMat.emissive.set('#f59e0b');
        obj.screenMat.color.set('#38bdf8');
        obj.screenMat.emissive.set('#38bdf8');
      } else {
        obj.beaconMat.color.set('#ef4444');
        obj.beaconMat.emissive.set('#ef4444');
        obj.screenMat.color.set('#ef4444');
        obj.screenMat.emissive.set('#ef4444');
      }
    }

    // Extraction beacon color
    if (snap.spyState.terminalsHacked >= TERMINALS_REQUIRED) {
      this.extractionRingMat.color.set('#eab308');
      this.extractionRingMat.emissive.set('#eab308');
      this.extractionRingMat.emissiveIntensity = 2.2;
    } else {
      this.extractionRingMat.color.set('#475569');
      this.extractionRingMat.emissive.set('#475569');
      this.extractionRingMat.emissiveIntensity = 0.5;
    }

    // Sync smoke clouds
    const activeIds = new Set(snap.smokes.map((s) => s.id));
    for (const [id, mesh] of this.smokeMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.scene.remove(mesh);
        this.smokeMeshes.delete(id);
      }
    }
    for (const s of snap.smokes) {
      if (!this.smokeMeshes.has(s.id)) {
        const g = this.createSmokeCloudMesh();
        g.position.set(s.x, 0, s.z);
        this.scene.add(g);
        this.smokeMeshes.set(s.id, g);
      }
    }
  }

  public triggerSniperShotFx(impact: { x: number; y: number; z: number }) {
    this.recoilPitch += 0.048;
    this.recoilYaw += (Math.random() - 0.5) * 0.02;
    this.muzzleFlashFade = 1.0;
    this.impactTracerFade = 1.0;

    const posAttr = this.impactTracerLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setXYZ(0, SNIPER_ROOFTOP_POS.x, SNIPER_ROOFTOP_POS.y - 0.12, SNIPER_ROOFTOP_POS.z - 0.4);
    posAttr.setXYZ(1, impact.x, impact.y, impact.z);
    posAttr.needsUpdate = true;
    this.impactTracerLine.visible = true;

    soundEngine.playGunshot();
  }

  public getSniperAimDirection(): { x: number; y: number; z: number } {
    _rayDir.set(0, 0, -1);
    _rayDir.applyEuler(new THREE.Euler(this.sniperPitch + this.recoilPitch, this.sniperYaw + this.recoilYaw, 0, 'YXZ'));
    _rayDir.normalize();
    return { x: _rayDir.x, y: _rayDir.y, z: _rayDir.z };
  }

  private buildLighting() {
    // Dusk warm-amber sunset key + cool indigo sky hemisphere fill
    const hemi = new THREE.HemisphereLight('#6366f1', '#1e1b4b', 0.75);
    this.scene.add(hemi);

    this.keyLight = new THREE.DirectionalLight('#fb923c', 1.65);
    this.keyLight.position.set(-28, 36, -24);
    this.keyLight.castShadow = this.renderer.shadowMap.enabled;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 5;
    this.keyLight.shadow.camera.far = 110;
    this.keyLight.shadow.camera.left = -32;
    this.keyLight.shadow.camera.right = 32;
    this.keyLight.shadow.camera.top = 32;
    this.keyLight.shadow.camera.bottom = -32;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.02;
    this.scene.add(this.keyLight);

    const rimLight = new THREE.DirectionalLight('#38bdf8', 0.55);
    rimLight.position.set(25, 22, 30);
    this.scene.add(rimLight);
  }

  private buildCityAndPlaza() {
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const cobble = createCobblestoneTexture(maxAniso);
    const concreteTex = createConcreteTexture(maxAniso);

    // Outer ground apron extending into horizon fog (no floating void!)
    const outerGround = new THREE.Mesh(
      new THREE.PlaneGeometry(240, 240),
      new THREE.MeshStandardMaterial({ color: '#111319', roughness: 0.92, metalness: 0.05 })
    );
    outerGround.rotation.x = -Math.PI / 2;
    outerGround.position.y = -0.04;
    outerGround.receiveShadow = true;
    this.scene.add(outerGround);

    // Concrete plaza base
    const concreteBase = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA_HALF_SIZE * 2 + 4, ARENA_HALF_SIZE * 2 + 4),
      new THREE.MeshStandardMaterial({ map: concreteTex, roughness: 0.88, metalness: 0.05 })
    );
    concreteBase.rotation.x = -Math.PI / 2;
    concreteBase.position.y = 0;
    concreteBase.receiveShadow = true;
    this.scene.add(concreteBase);

    // Cobblestone cross walkways & central square (offset +0.02 on Y to prevent Z-fighting)
    const cobbleMat = new THREE.MeshStandardMaterial({
      map: cobble.map,
      roughnessMap: cobble.roughnessMap,
      roughness: 0.82,
      metalness: 0.08,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const centralSq = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), cobbleMat);
    centralSq.rotation.x = -Math.PI / 2;
    centralSq.position.y = 0.02;
    centralSq.receiveShadow = true;
    this.scene.add(centralSq);

    const pathNS = new THREE.Mesh(new THREE.PlaneGeometry(6.5, ARENA_HALF_SIZE * 2), cobbleMat);
    pathNS.rotation.x = -Math.PI / 2;
    pathNS.position.y = 0.022;
    pathNS.receiveShadow = true;
    this.scene.add(pathNS);

    const pathEW = new THREE.Mesh(new THREE.PlaneGeometry(ARENA_HALF_SIZE * 2, 6.5), cobbleMat);
    pathEW.rotation.x = -Math.PI / 2;
    pathEW.position.y = 0.024;
    pathEW.receiveShadow = true;
    this.scene.add(pathEW);

    // Low perimeter plaza curb / balustrade
    const curbMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.75 });
    const curbCoords: Array<[number, number, number, number]> = [
      [0, -ARENA_HALF_SIZE - 0.5, ARENA_HALF_SIZE * 2 + 2, 1],
      [0, ARENA_HALF_SIZE + 0.5, ARENA_HALF_SIZE * 2 + 2, 1],
      [-ARENA_HALF_SIZE - 0.5, 0, 1, ARENA_HALF_SIZE * 2 + 2],
      [ARENA_HALF_SIZE + 0.5, 0, 1, ARENA_HALF_SIZE * 2 + 2],
    ];
    for (const [cx, cz, w, d] of curbCoords) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(w, 0.7, d), curbMat);
      curb.position.set(cx, 0.35, cz);
      curb.receiveShadow = true;
      this.scene.add(curb);
    }

    // Central Fountain
    const fountain = buildFountainGroup();
    fountain.group.position.set(FOUNTAIN_POS.x, 0, FOUNTAIN_POS.z);
    this.fountainWater = fountain.waterMesh;
    this.scene.add(fountain.group);

    // Fountain water spray particles
    const dropCount = 48;
    const dropPos = new Float32Array(dropCount * 3);
    for (let i = 0; i < dropCount; i++) {
      const ang = (i / dropCount) * Math.PI * 2;
      dropPos[i * 3] = Math.cos(ang) * 0.4;
      dropPos[i * 3 + 1] = 2.1 + (i % 6) * 0.15;
      dropPos[i * 3 + 2] = Math.sin(ang) * 0.4;
    }
    const dropGeo = new THREE.BufferGeometry();
    dropGeo.setAttribute('position', new THREE.BufferAttribute(dropPos, 3));
    this.fountainDrops = new THREE.Points(
      dropGeo,
      new THREE.PointsMaterial({ color: '#bae6fd', size: 0.16, transparent: true, opacity: 0.75 })
    );
    this.scene.add(this.fountainDrops);

    // Park Benches
    for (const b of BENCHES) {
      const bench = buildBenchGroup();
      bench.position.set(b.position.x, 0, b.position.z);
      bench.rotation.y = b.rotationY;
      this.scene.add(bench);
    }

    // Two Canopies
    for (const c of CANOPIES) {
      const canopy = buildCanopyGroup(c.width, c.depth, c.height);
      canopy.position.set(c.position.x, 0, c.position.z);
      this.scene.add(canopy);
    }

    // Trees
    TREES.forEach((t, idx) => {
      const tree = buildTreeGroup(t.scale, (idx % 3) - 1);
      tree.position.set(t.position.x, 0, t.position.z);
      this.scene.add(tree);
    });

    // Warm Street Lamps
    for (const l of STREET_LAMPS) {
      const { group, light } = buildStreetLampGroup();
      group.position.set(l.position.x, 0, l.position.z);
      this.lampLights.push(light);
      this.scene.add(group);
    }

    // 4 Sabotage Terminals
    for (const term of TERMINALS) {
      const built = buildTerminalGroup();
      built.group.position.set(term.position.x, 0, term.position.z);
      built.group.rotation.y = term.rotationY;
      this.terminalObjs.push(built);
      this.scene.add(built.group);
    }

    // Extraction Point
    const ext = buildExtractionGroup();
    ext.group.position.set(EXTRACTION_POINT.x, 0, EXTRACTION_POINT.z);
    this.extractionRingMat = ext.ringMat;
    this.scene.add(ext.group);

    // Surrounding High-Rise City Buildings + Sniper Rooftop Building
    const buildingDefs: Array<[number, number, number, number, number]> = [
      // [x, z, width, depth, height]
      [0, 38, 16, 12, 20.5], // Sniper's rooftop building!
      [-24, 38, 18, 14, 28],
      [24, 38, 18, 14, 32],
      [-38, -14, 16, 20, 36],
      [-38, 14, 16, 20, 29],
      [38, -14, 16, 20, 34],
      [38, 14, 16, 20, 27],
      [-22, -38, 20, 14, 38],
      [0, -40, 20, 14, 42],
      [22, -38, 20, 14, 35],
    ];

    buildingDefs.forEach(([bx, bz, bw, bd, bh], idx) => {
      const { map, emissiveMap } = createBuildingFacadeTexture(idx + 1, maxAniso);
      const bGroup = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({
        map,
        emissive: '#ffffff',
        emissiveMap,
        emissiveIntensity: 0.75,
        roughness: 0.68,
        metalness: 0.2,
      });
      const roofMat = new THREE.MeshStandardMaterial({
        color: '#1e293b',
        roughness: 0.85,
        metalness: 0.15,
      });
      const body = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), [
        bodyMat,
        bodyMat,
        roofMat,
        roofMat,
        bodyMat,
        bodyMat,
      ]);
      body.position.y = bh / 2;
      body.receiveShadow = true;
      bGroup.add(body);

      // Rooftop parapet trim
      const parapet = new THREE.Mesh(
        new THREE.BoxGeometry(bw + 0.4, 0.55, bd + 0.4),
        new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.6, metalness: 0.4 })
      );
      parapet.position.y = bh + 0.25;
      bGroup.add(parapet);

      bGroup.position.set(bx, 0, bz);
      this.scene.add(bGroup);
    });
  }

  private buildDynamicFx() {
    // Sniper red warning laser line
    const laserGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -1),
    ]);
    this.sniperLaserLine = new THREE.Line(
      laserGeo,
      new THREE.LineBasicMaterial({ color: '#ef4444', transparent: true, opacity: 0.75 })
    );
    this.sniperLaserLine.visible = false;
    this.scene.add(this.sniperLaserLine);

    // Bullet tracer line
    const tracerGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -1),
    ]);
    this.impactTracerLine = new THREE.Line(
      tracerGeo,
      new THREE.LineBasicMaterial({ color: '#fde047', transparent: true, opacity: 0.9 })
    );
    this.impactTracerLine.visible = false;
    this.scene.add(this.impactTracerLine);

    // Muzzle flash light
    this.sniperMuzzleLight = new THREE.PointLight('#fbbf24', 0, 12, 2);
    this.sniperMuzzleLight.position.set(
      SNIPER_ROOFTOP_POS.x,
      SNIPER_ROOFTOP_POS.y,
      SNIPER_ROOFTOP_POS.z - 0.5
    );
    this.scene.add(this.sniperMuzzleLight);

    // Electrical hacking spark particles (pooled!)
    const sparkCount = 24;
    const sparkArr = new Float32Array(sparkCount * 3);
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkArr, 3));
    this.sparkParticles = new THREE.Points(
      sparkGeo,
      new THREE.PointsMaterial({ color: '#38bdf8', size: 0.22, transparent: true, opacity: 0.9 })
    );
    this.sparkParticles.visible = false;
    this.scene.add(this.sparkParticles);
  }

  private createSmokeCloudMesh(): THREE.Group {
    const g = new THREE.Group();
    const smokeMat = new THREE.MeshStandardMaterial({
      color: '#94a3b8',
      roughness: 0.95,
      metalness: 0,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2;
      const dist = i === 0 ? 0 : 1.4 + (i % 3) * 0.95;
      const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(1.75 + (i % 2) * 0.5, 1), smokeMat);
      puff.position.set(
        Math.cos(ang) * dist,
        1.1 + (i % 3) * 0.65,
        Math.sin(ang) * dist
      );
      g.add(puff);
    }
    return g;
  }

  public handleResize() {
    if (this.disposed || !this.camera || !this.renderer) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private startLoop() {
    const tick = () => {
      if (this.disposed) return;
      const delta = Math.min(0.1, this.clock.getDelta());
      const elapsed = this.clock.getElapsedTime();

      this.updateScene(delta, elapsed);
      this.renderer.render(this.scene, this.camera);

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      this.frameId = window.setTimeout(tick, 16);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  private updateScene(dt: number, elapsed: number) {
    // Animate fountain spray & water shimmer
    if (this.fountainWater) {
      this.fountainWater.position.y = 0.38 + Math.sin(elapsed * 2.5) * 0.015;
    }
    if (this.fountainDrops) {
      const pos = this.fountainDrops.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const phase = (elapsed * 1.4 + i * 0.17) % 1;
        const ang = (i / pos.count) * Math.PI * 2;
        const r = 0.25 + phase * 1.8;
        const y = 2.1 + Math.sin(phase * Math.PI) * 1.3 - phase * 1.6;
        pos.setXYZ(i, Math.cos(ang) * r, Math.max(0.45, y), Math.sin(ang) * r);
      }
      pos.needsUpdate = true;
    }

    // Smoothly interpolate 18 NPCs
    for (let i = 0; i < this.npcRigs.length; i++) {
      const entry = this.npcRigs[i];
      entry.rig.group.position.x = THREE.MathUtils.damp(
        entry.rig.group.position.x,
        entry.targetX,
        8,
        dt
      );
      entry.rig.group.position.z = THREE.MathUtils.damp(
        entry.rig.group.position.z,
        entry.targetZ,
        8,
        dt
      );
      entry.rig.group.rotation.y = entry.targetRotY;
      animateHumanoidRig(entry.rig, entry.state, elapsed, i * 1.37);
    }

    // Smoothly interpolate Spy rig
    if (this.spyRig) {
      this.spyRig.group.position.x = THREE.MathUtils.damp(
        this.spyRig.group.position.x,
        this.spyPos.x,
        12,
        dt
      );
      this.spyRig.group.position.z = THREE.MathUtils.damp(
        this.spyRig.group.position.z,
        this.spyPos.z,
        12,
        dt
      );
      this.spyRig.group.rotation.y = this.spyRotY;
      animateHumanoidRig(this.spyRig, this.spyAction, elapsed, 0);
    }

    // Electrical sparks on terminal being hacked
    let hackingTermId = -1;
    if (this.latestSnapshot) {
      const activeTerm = this.latestSnapshot.terminals.find((t) => t.beingHacked);
      if (activeTerm) hackingTermId = activeTerm.id;
    }
    if (hackingTermId >= 0) {
      const tPos = TERMINALS[hackingTermId].position;
      this.sparkParticles.visible = true;
      const arr = this.sparkParticles.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < arr.count; i++) {
        arr.setXYZ(
          i,
          tPos.x + (Math.random() - 0.5) * 1.1,
          0.9 + Math.random() * 0.9,
          tPos.z + (Math.random() - 0.5) * 1.1
        );
      }
      arr.needsUpdate = true;
      if (this.mode === 'spy') soundEngine.playHackSpark();
    } else {
      this.sparkParticles.visible = false;
    }

    // Rotate smoke clouds gently
    for (const g of this.smokeMeshes.values()) {
      g.rotation.y += dt * 0.35;
    }

    // Sniper red laser beam when breath held too long
    const laserOn = Boolean(this.latestSnapshot?.sniperState.laserActive);
    this.sniperLaserLine.visible = laserOn && this.mode !== 'menu';
    if (this.sniperLaserLine.visible && this.latestSnapshot) {
      const sYaw = this.mode === 'sniper' ? this.sniperYaw : this.latestSnapshot.sniperState.yaw;
      const sPitch = this.mode === 'sniper' ? this.sniperPitch : this.latestSnapshot.sniperState.pitch;
      _rayDir.set(0, 0, -1).applyEuler(new THREE.Euler(sPitch, sYaw, 0, 'YXZ')).normalize();
      const tGround = sPitch < -0.02 ? -SNIPER_ROOFTOP_POS.y / _rayDir.y : 60;
      const dist = Math.min(80, Math.max(5, tGround));
      const posAttr = this.sniperLaserLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      posAttr.setXYZ(0, SNIPER_ROOFTOP_POS.x, SNIPER_ROOFTOP_POS.y - 0.1, SNIPER_ROOFTOP_POS.z - 0.3);
      posAttr.setXYZ(
        1,
        SNIPER_ROOFTOP_POS.x + _rayDir.x * dist,
        Math.max(0.1, SNIPER_ROOFTOP_POS.y + _rayDir.y * dist),
        SNIPER_ROOFTOP_POS.z + _rayDir.z * dist
      );
      posAttr.needsUpdate = true;
    }

    // Decay tracer & muzzle flash
    if (this.muzzleFlashFade > 0) {
      this.muzzleFlashFade = Math.max(0, this.muzzleFlashFade - dt * 10);
      this.sniperMuzzleLight.intensity = this.muzzleFlashFade * 16;
    }
    if (this.impactTracerFade > 0) {
      this.impactTracerFade = Math.max(0, this.impactTracerFade - dt * 3.5);
      (this.impactTracerLine.material as THREE.LineBasicMaterial).opacity = this.impactTracerFade;
      if (this.impactTracerFade <= 0) this.impactTracerLine.visible = false;
    }

    // Recoil recovery
    this.recoilPitch = THREE.MathUtils.damp(this.recoilPitch, 0, 9, dt);
    this.recoilYaw = THREE.MathUtils.damp(this.recoilYaw, 0, 9, dt);

    // Update Camera by Mode
    if (this.mode === 'menu') {
      const ang = elapsed * 0.12;
      this.camera.position.set(Math.sin(ang) * 28, 17, Math.cos(ang) * 28);
      this.camera.lookAt(0, 2, 0);
    } else if (this.mode === 'sniper') {
      const targetFov = this.sniperZoom === 6 ? 11 : this.sniperZoom === 3 ? 23 : 54;
      if (Math.abs(this.camera.fov - targetFov) > 0.1) {
        this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 14, dt);
        this.camera.updateProjectionMatrix();
      }

      // Subtle breathing sway (reduced when holding breath)
      this.swayPhase += dt * (this.holdingBreath ? 1.1 : 2.1);
      const swayAmp = this.holdingBreath ? 0.0007 : 0.0045;
      const swayX = Math.sin(this.swayPhase) * swayAmp;
      const swayY = Math.cos(this.swayPhase * 1.4) * swayAmp;

      this.camera.position.set(SNIPER_ROOFTOP_POS.x, SNIPER_ROOFTOP_POS.y, SNIPER_ROOFTOP_POS.z);
      this.camera.rotation.order = 'YXZ';
      this.camera.rotation.y = this.sniperYaw + this.recoilYaw + swayX;
      this.camera.rotation.x = this.sniperPitch + this.recoilPitch + swayY;
      this.camera.rotation.z = 0;

      if (this.holdingBreath && this.latestSnapshot) {
        const intensity = Math.min(1, this.latestSnapshot.sniperState.breathTime / 5);
        soundEngine.playHeartbeat(intensity);
      }
    } else if (this.mode === 'spy') {
      const camDist = 5.4;
      const camHeight = 2.45;
      const targetX = this.spyPos.x + Math.sin(this.spyCameraYaw) * camDist;
      const targetZ = this.spyPos.z + Math.cos(this.spyCameraYaw) * camDist;
      const targetY = 1.45 + Math.sin(this.spyCameraPitch) * camHeight;

      _v1.set(
        THREE.MathUtils.clamp(targetX, -ARENA_HALF_SIZE + 0.5, ARENA_HALF_SIZE - 0.5),
        Math.max(1.1, targetY),
        THREE.MathUtils.clamp(targetZ, -ARENA_HALF_SIZE + 0.5, ARENA_HALF_SIZE - 0.5)
      );
      this.camera.position.lerp(_v1, 1 - Math.exp(-12 * dt));
      _v2.set(this.spyPos.x, 1.35, this.spyPos.z);
      this.camera.lookAt(_v2);
    }
  }

  public isPointInSmoke(x: number, z: number): boolean {
    if (!this.latestSnapshot) return false;
    return this.latestSnapshot.smokes.some(
      (s) => Math.hypot(x - s.x, z - s.z) < SMOKE_RADIUS
    );
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
